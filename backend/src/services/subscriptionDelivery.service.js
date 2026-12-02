import { supabaseAdmin } from "../config/supabase.js";
import { debitWalletForDelivery } from "./wallet.service.js";
import { notifyCustomerDeliveryStatusChange } from "./whatsappDeliveryNotification.service.js";

function getIndiaToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}


export async function getTodayDeliveriesService() {
  const today = getIndiaToday();

  return await supabaseAdmin
    .from("subscription_deliveries")
    .select(`
      *,
      customers(
        id,
        full_name,
        phone
      ),
      addresses(
        house_no,
        street,
        area,
        city,
        state,
        pincode
      ),
      delivery_boys(
        id,
        full_name,
        phone
      ),
      subscription_delivery_items(
        *,
        products(
          id,
          size,
          name,
          image
        )
      )
    `)
    .eq("delivery_date", today)
    .order("created_at", { ascending: false });
}
export async function getDeliveryByIdService(id) {
  return await supabaseAdmin
    .from("subscription_deliveries")
    .select(`
      *,
      customers(*),
      addresses(*),
      delivery_boys(*),
      subscription_delivery_items(
        *,
        products(*)
      )
    `)
    .eq("id", id)
    .single();
}
export async function assignDeliveryBoyService(
  deliveryId,
  deliveryBoyId
) {
  const { data, error } = await supabaseAdmin
    .from("subscription_deliveries")
    .update({
      delivery_boy_id: deliveryBoyId,
      status: "Assigned",
      assigned_at: new Date().toISOString(),
    })
    .eq("id", deliveryId)
    .select("id, delivery_number, delivery_date, customer_id, status")
    .single();

  if (error) return { data: null, error };

  // WhatsApp is sent only after the assignment is saved.
  try {
    await notifyCustomerDeliveryStatusChange({
      customerId: data.customer_id,
      deliveryId: data.id,
      deliveryNumber: data.delivery_number,
      deliveryDate: data.delivery_date,
      status: data.status,
    });
  } catch (notificationError) {
    console.error(
      "WhatsApp notification after delivery assignment failed:",
      notificationError?.message || notificationError
    );
  }

  return { data, error: null };
}
export async function updateDeliveryStatusService(
  deliveryId,
  status,
  type
) {
  const now = new Date().toISOString();

  // ==========================================================
  // ORDER DELIVERY
  // ==========================================================

  if (type === "Order") {
    const update = {
      status,
      updated_at: now,
    };

    if (status === "Out for Delivery") {
      update.out_for_delivery_at = now;
    }

    if (status === "Delivered") {
      update.delivery_completed_at = now;
    }

    const { data, error } = await supabaseAdmin
      .from("orders")
      .update(update)
      .eq("id", deliveryId)
      .select()
      .single();

    if (error) {
      throw error;
    }

    return {
      data,
      wallet: null,
    };
  }

  // ==========================================================
  // SUBSCRIPTION DELIVERY
  // ==========================================================

  if (type === "Subscription") {
    // --------------------------------------------------------
    // 1. GET DELIVERY + SUBSCRIPTION + ITEMS
    // --------------------------------------------------------

   const { data: delivery, error: deliveryError } =
  await supabaseAdmin
    .from("subscription_deliveries")
    .select(`
      id,
      delivery_number,
      delivery_date,
      customer_id,
      subscription_id,
      status,
      wallet_debited_amount,
      wallet_balance_after,
      subscriptions(
        id,
        customer_id,
        payment_method,
        payment_status
      ),
      subscription_delivery_items(
        id,
        quantity,
        size,
        unit_price,
        total_price
      )
    `)
        .eq("id", deliveryId)
        .single();

    // Check the lookup result before reading any delivery fields.
    if (deliveryError) {
      throw deliveryError;
    }

    if (!delivery) {
      throw new Error("Subscription delivery not found");
    }

    const previousStatus = String(delivery.status || "").trim();

    // --------------------------------------------------------
    // 2. PREVENT DUPLICATE DELIVERY
    // --------------------------------------------------------

    if (
      status === "Delivered" &&
      String(delivery.status || "").toLowerCase() === "delivered"
    ) {
      return {
        data: delivery,
        wallet: {
          debited: Number(delivery.wallet_debited_amount || 0),
          balanceAfter:
            delivery.wallet_balance_after !== null &&
            delivery.wallet_balance_after !== undefined
              ? Number(delivery.wallet_balance_after)
              : null,
          alreadyProcessed: true,
        },
      };
    }

    // --------------------------------------------------------
    // 3. CALCULATE DELIVERY TOTAL
    // --------------------------------------------------------

    const deliveryItems =
      delivery.subscription_delivery_items || [];

    const deliveryTotal = deliveryItems.reduce(
      (total, item) => {
        const itemTotal = Number(
          item.total_price ??
            Number(item.quantity || 0) *
              Number(item.unit_price || 0)
        );

        return total + (Number.isFinite(itemTotal) ? itemTotal : 0);
      },
      0
    );

    if (deliveryTotal < 0) {
      throw new Error("Invalid delivery amount");
    }

    // --------------------------------------------------------
    // 4. DETERMINE PAYMENT TYPE
    // --------------------------------------------------------

    const subscription = delivery.subscriptions;

    if (!subscription) {
      throw new Error("Subscription not found for delivery");
    }

    const paymentMethod = String(
      subscription.payment_method || ""
    )
      .trim()
      .toLowerCase();

    const paymentStatus = String(
      subscription.payment_status || ""
    )
      .trim()
      .toLowerCase();

    /*
     * IMPORTANT:
     *
     * Only ONLINE / PREPAID subscriptions use wallet.
     *
     * We do NOT use:
     *
     * paymentStatus === "paid"
     *
     * to identify prepaid because a COD/Postpaid subscription
     * could also become Paid later.
     */

    const isPrepaid =
      paymentMethod === "online" ||
      paymentMethod === "prepaid";

    const isPostpaid =
      paymentMethod === "cod" ||
      paymentMethod === "postpaid";

    // --------------------------------------------------------
    // 5. PREPAID WALLET PROCESSING
    // --------------------------------------------------------

    let walletResult = null;

    if (status === "Delivered" && isPrepaid) {
      if (deliveryTotal <= 0) {
        throw new Error(
          "Cannot debit wallet because delivery amount is zero"
        );
      }

      walletResult = await debitWalletForDelivery({
        customerId: delivery.customer_id,
        amount: deliveryTotal,
        deliveryId: delivery.id,
        deliveryNumber: delivery.delivery_number,
      });

      if (!walletResult || walletResult.success !== true) {
        throw new Error(
          walletResult?.message ||
            "Insufficient wallet balance"
        );
      }
    }

    // --------------------------------------------------------
    // 6. BUILD DELIVERY UPDATE
    // --------------------------------------------------------

    const update = {
      status,
      updated_at: now,
    };

    if (status === "Out for Delivery") {
      update.out_for_delivery_at = now;
    }

    if (status === "Delivered") {
      update.delivery_completed_at = now;
    }

    // --------------------------------------------------------
    // 7. SAVE WALLET INFORMATION
    // --------------------------------------------------------

    if (status === "Delivered" && isPrepaid) {
      update.wallet_debited_amount = deliveryTotal;
      update.wallet_balance_after =
        walletResult.newBalance;

      update.payment_status = "Paid";
    }

    // --------------------------------------------------------
    // 8. POSTPAID / COD
    // --------------------------------------------------------

    if (status === "Delivered" && isPostpaid) {
      /*
       * No wallet deduction.
       *
       * The delivery amount remains part of the customer's
       * outstanding/monthly bill.
       */
    }

    // --------------------------------------------------------
    // 9. UPDATE DELIVERY
    // --------------------------------------------------------

    const { data: updatedDelivery, error: updateError } =
      await supabaseAdmin
        .from("subscription_deliveries")
        .update(update)
        .eq("id", deliveryId)
        .select()
        .single();

    if (updateError) {
      throw updateError;
    }

    // Send only after the delivery status has been saved successfully.
    // A repeated request with the same status does not send another message.
    if (previousStatus !== String(status || "").trim()) {
      try {
        const notificationResult = await notifyCustomerDeliveryStatusChange({
          customerId: delivery.customer_id,
          deliveryId: delivery.id,
          deliveryNumber: delivery.delivery_number,
          deliveryDate: delivery.delivery_date,
          status,
        });

        if (notificationResult.sent) {
          console.log("WhatsApp delivery status notification sent:", {
            deliveryId: delivery.id,
            status,
            messageId: notificationResult.messageId,
          });
        } else {
          console.log("WhatsApp delivery status notification skipped:", {
            deliveryId: delivery.id,
            reason: notificationResult.reason,
          });
        }
      } catch (notificationError) {
        // Do not fail or roll back a successfully saved delivery status
        // because an external WhatsApp send failed.
        console.error(
          "WhatsApp delivery status notification failed:",
          notificationError?.message || notificationError
        );
      }
    }
    // ==========================================================
// AUTO PAUSE WHEN PREPAID WALLET REACHES ZERO
// ==========================================================

if (
  status === "Delivered" &&
  isPrepaid &&
  walletResult &&
  walletResult.newBalance <= 0
) {
  console.log(
    "PREPAID WALLET REACHED ZERO → PAUSING SUBSCRIPTION:",
    delivery.subscription_id
  );

  const { error: pauseError } = await supabaseAdmin
    .from("subscriptions")
    .update({
      status: "Paused",
      is_paused: true,
      updated_at: new Date().toISOString(),
    })
    .eq("id", delivery.subscription_id);

  if (pauseError) {
    console.error(
      "AUTO PAUSE AFTER WALLET ZERO ERROR:",
      pauseError
    );

    throw pauseError;
  }

  console.log(
    "SUBSCRIPTION PAUSED BECAUSE WALLET BALANCE IS ZERO"
  );
}

    // --------------------------------------------------------
    // 10. RETURN RESULT
    // --------------------------------------------------------

    return {
      data: updatedDelivery,

      wallet: walletResult
        ? {
            debited: walletResult.debitedAmount,
            previousBalance:
              walletResult.previousBalance,
            balanceAfter:
              walletResult.newBalance,
            message: walletResult.message,
            alreadyProcessed: false,
          }
        : null,

      billing: {
        deliveryAmount: deliveryTotal,
        paymentType: isPrepaid
          ? "Prepaid"
          : isPostpaid
          ? "Postpaid"
          : paymentMethod || "Unknown",
      },
    };
  }

  // ==========================================================
  // INVALID DELIVERY TYPE
  // ==========================================================

  throw new Error(
    `Invalid delivery type: ${type}`
  );
}
export async function deleteDeliveryService(id) {
  return await supabaseAdmin
    .from("subscription_deliveries")
    .delete()
    .eq("id", id);
}
// ==========================================
// SIZE-SPECIFIC PRODUCT PRICING
// ==========================================

function normalizeSizeVolume(value) {
  if (value === null || value === undefined) {
    return null;
  }

  const text = String(value)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");

  if (!text) return null;

  // Convert litres to ml
  const litreMatch = text.match(/^(\d+(?:\.\d+)?)l$/);
  if (litreMatch) {
    return Number(litreMatch[1]) * 1000;
  }

  // Keep ml as ml
  const mlMatch = text.match(/^(\d+(?:\.\d+)?)ml$/);
  if (mlMatch) {
    return Number(mlMatch[1]);
  }

  return null;
}

async function getProductSizePrice(productId, size) {
  if (!productId || !size) {
    throw new Error(
      `Product ID and size are required for pricing. productId=${productId}, size=${size}`
    );
  }

  const { data: sizes, error } = await supabaseAdmin
    .from("product_sizes")
    .select(`
      id,
      product_id,
      label,
      price,
      is_active
    `)
    .eq("product_id", productId)
    .eq("is_active", true);

  if (error) {
    throw error;
  }

 const requestedVolume = normalizeSizeVolume(size);

const matchingSize = (sizes || []).find(
  (item) => {
    const itemVolume = normalizeSizeVolume(item.label);

    return (
      requestedVolume !== null &&
      itemVolume !== null &&
      itemVolume === requestedVolume
    );
  }
);

  if (!matchingSize) {
    throw new Error(
      `No active price found for product ${productId}, size "${size}".`
    );
  }

  const price = Number(matchingSize.price);

  if (!Number.isFinite(price) || price < 0) {
    throw new Error(
      `Invalid price for product ${productId}, size "${size}".`
    );
  }

  return price;
}
// ==========================================================
// AUTO RESUME PAUSED SUBSCRIPTIONS
// ==========================================================

export async function autoResumePausedSubscriptionsService() {
  const today = getIndiaToday();

  console.log("=================================");
  console.log("AUTO RESUME CHECK");
  console.log("Today:", today);

  const {
    data: subscriptions,
    error: fetchError,
  } = await supabaseAdmin
    .from("subscriptions")
    .select(`
      id,
      customer_id,
      payment_method,
      status,
      is_paused,
      pause_from,
      pause_to,
      end_date,
      paused_days,
      subscription_items(
        product_id,
        size,
        quantity
      )
    `)
    .eq("is_paused", true)
    .lte("pause_to", today)
    .in("status", ["Active", "Paused"]);

  if (fetchError) throw fetchError;

  if (!subscriptions || subscriptions.length === 0) {
    console.log("AUTO RESUME: No subscriptions to resume.");
    return [];
  }

  const resumed = [];

  for (const subscription of subscriptions) {
    try {
      const paymentMethod = String(
        subscription.payment_method || ""
      ).trim().toLowerCase();

      const isPrepaid =
        paymentMethod === "online" ||
        paymentMethod === "prepaid";

      // Preserve the existing prepaid wallet validation.
      if (isPrepaid) {
        const { data: wallet, error: walletError } =
          await supabaseAdmin
            .from("wallet_accounts")
            .select("balance, status")
            .eq("customer_id", subscription.customer_id)
            .maybeSingle();

        if (walletError) throw walletError;

        const walletBalance =
          wallet?.status === "Active"
            ? Number(wallet.balance)
            : 0;

        const { data: overrides, error: overridesError } =
          await supabaseAdmin
            .from("subscription_delivery_overrides")
            .select("product_id, size, quantity")
            .eq("subscription_id", subscription.id)
            .eq("delivery_date", today)
            .eq("status", "Scheduled");

        if (overridesError) throw overridesError;

        let nextDeliveryAmount = 0;

        for (const item of subscription.subscription_items || []) {
          let quantity = Number(item.quantity || 0);
          let size = item.size;

          const override = (overrides || []).find(
            (row) => row.product_id === item.product_id
          );

          if (override) {
            size = override.size;
            quantity = Number(override.quantity || 0);
          }

          if (quantity <= 0) continue;

          const unitPrice = await getProductSizePrice(
            item.product_id,
            size
          );

          nextDeliveryAmount += quantity * unitPrice;
        }

        if (
          !Number.isFinite(walletBalance) ||
          walletBalance < nextDeliveryAmount ||
          nextDeliveryAmount <= 0
        ) {
          console.log(
            "AUTO RESUME SKIPPED: prepaid wallet insufficient",
            {
              subscriptionId: subscription.id,
              walletBalance,
              nextDeliveryAmount,
            }
          );

          continue;
        }
      }

      // Calculate completed pause days using IST calendar dates.
      const pauseFrom = new Date(
        `${subscription.pause_from}T00:00:00+05:30`
      );

      const resumeDate = new Date(
        `${today}T00:00:00+05:30`
      );

      const pausedDaysThisPeriod = Math.max(
  0,
  Math.floor(
    (resumeDate.getTime() - pauseFrom.getTime()) /
      86400000
  ) + 1
);

      const previousPausedDays = Number(
        subscription.paused_days || 0
      );

      const totalPausedDays =
        previousPausedDays + pausedDaysThisPeriod;

      const updatePayload = {
        status: "Active",
        is_paused: false,
        pause_from: null,
        pause_to: null,
        paused_days: totalPausedDays,
        updated_at: new Date().toISOString(),
      };

      // Extend expiry only for prepaid subscriptions.
      if (isPrepaid && pausedDaysThisPeriod > 0) {
        if (!subscription.end_date) {
          throw new Error(
            "Subscription expiry date is missing."
          );
        }

        const newEndDate = new Date(
          `${subscription.end_date}T00:00:00Z`
        );

        newEndDate.setUTCDate(
          newEndDate.getUTCDate() + pausedDaysThisPeriod
        );

        updatePayload.end_date =
          newEndDate.toISOString().slice(0, 10);
      }

      // Conditional update prevents a second resume from extending expiry.
      const {
        data: updatedSubscription,
        error: updateError,
      } = await supabaseAdmin
        .from("subscriptions")
        .update(updatePayload)
        .eq("id", subscription.id)
        .eq("is_paused", true)
        .select()
        .maybeSingle();

      if (updateError) throw updateError;

      if (!updatedSubscription) {
        console.log(
          "AUTO RESUME SKIPPED: already resumed",
          subscription.id
        );
        continue;
      }

      resumed.push(updatedSubscription);

      console.log("AUTO RESUMED:", {
        subscriptionId: subscription.id,
        paymentMethod,
        pausedDaysThisPeriod,
        endDate: updatedSubscription.end_date,
      });
    } catch (error) {
      console.error(
        `AUTO RESUME FAILED for ${subscription.id}:`,
        error.message
      );
    }
  }

  console.log(
    `AUTO RESUME COMPLETED: ${resumed.length} subscription(s).`
  );

  return resumed;
}

export async function generateTodayDeliveriesService() {
  const today = getIndiaToday();

  await autoResumePausedSubscriptionsService();

  // 1. Fetch active subscriptions and their products
  const {
    data: subscriptions,
    error,
  } = await supabaseAdmin
    .from("subscriptions")
    .select(`
      *,
      subscription_items(
        *,
        products(*)
      )
    `)
    .eq("status", "Active");

  if (error) throw error;

  const created = [];
  const updated = [];
  let skipped = 0;

  for (const subscription of subscriptions || []) {
    try {
      console.log("=================================");
      console.log("CHECKING SUBSCRIPTION:", subscription.id);
      console.log("Customer:", subscription.customer_id);
      console.log("Payment method:", subscription.payment_method);
      console.log("Today:", today);

      // 2. Determine prepaid/postpaid BEFORE checking dates.
      const paymentMethod = String(
        subscription.payment_method || ""
      )
        .trim()
        .toLowerCase();

      const isPrepaid =
        paymentMethod === "online" ||
        paymentMethod === "prepaid";

      // Prepaid ignores start/end dates.
      // Postpaid still respects subscription dates.
      const normalEligible = shouldGenerateDelivery(
        subscription,
        today,
        // { ignoreSubscriptionDates: isPrepaid }
      );

      console.log("NORMAL DELIVERY ELIGIBLE:", {
        subscriptionId: subscription.id,
        isPrepaid,
        normalEligible,
      });

      // 3. Fetch today's scheduled delivery overrides
      const {
        data: deliveryOverrides,
        error: overrideError,
      } = await supabaseAdmin
        .from("subscription_delivery_overrides")
        .select(`
          id,
          subscription_id,
          product_id,
          delivery_date,
          size,
          quantity,
          status
        `)
        .eq("subscription_id", subscription.id)
        .eq("delivery_date", today)
        .eq("status", "Scheduled");

      if (overrideError) throw overrideError;

      // 4. Fetch approved extra milk requests for today
      const {
        data: extraMilkRequests,
        error: extraError,
      } = await supabaseAdmin
        .from("extra_milk_requests")
        .select(`
          *,
          products(
            id,
            name,
            price,
            is_available
          )
        `)
        .eq("subscription_id", subscription.id)
        .eq("status", "Approved")
        .lte("from_date", today)
        .gte("to_date", today);

      if (extraError) throw extraError;

      const hasExtraMilk =
        (extraMilkRequests || []).length > 0;

      // No normal delivery and no approved extra milk
    const todayDate = new Date(`${today}T00:00:00`);

const outsideSubscriptionDates =
  (subscription.start_date &&
    todayDate < new Date(`${subscription.start_date}T00:00:00`)) ||
  (subscription.end_date &&
    todayDate > new Date(`${subscription.end_date}T00:00:00`));

if (outsideSubscriptionDates) {
  console.log("SKIPPED: Outside subscription date range.", {
    subscriptionId: subscription.id,
    today,
    startDate: subscription.start_date,
    endDate: subscription.end_date,
  });

  skipped++;
  continue;
}

if (!normalEligible && !hasExtraMilk) {
  console.log("SKIPPED: Not eligible for delivery.");
  skipped++;
  continue;
}

      // 6. Check if today's delivery already exists
      const {
        data: existingDelivery,
        error: existingError,
      } = await supabaseAdmin
        .from("subscription_deliveries")
        .select("id, delivery_number, status")
        .eq("subscription_id", subscription.id)
        .eq("delivery_date", today)
        .maybeSingle();

      if (existingError) throw existingError;

      let delivery;

      if (existingDelivery) {
        console.log(
          "TODAY'S DELIVERY ALREADY EXISTS:",
          existingDelivery.id
        );

        delivery = existingDelivery;
        updated.push(delivery);
      } else {
        // 7. Create today's delivery
        const deliveryNumber = await generateDeliveryNumber();

        const {
          data: newDelivery,
          error: deliveryError,
        } = await supabaseAdmin
          .from("subscription_deliveries")
          .insert({
            delivery_number: deliveryNumber,
            subscription_id: subscription.id,
            customer_id: subscription.customer_id,
            address_id: subscription.address_id,
            delivery_date: today,
            delivery_type: subscription.delivery_type,
            status: "Pending",
          })
          .select()
          .single();

        if (deliveryError) throw deliveryError;

        delivery = newDelivery;
        created.push(delivery);

        console.log("NEW DELIVERY CREATED:", delivery.id);
      }

      // 8. Build expected normal items and compare them with today's saved items.
      // This handles new deliveries, empty existing deliveries, and partially saved items.
      if (normalEligible) {
        const expectedNormalItems = [];

        for (const item of subscription.subscription_items || []) {
          let quantity = Number(item.quantity || 0);
          let size = item.size;
          const productOverride = (deliveryOverrides || []).find(
            (override) => override.product_id === item.product_id
          );

          if (productOverride) {
            size = productOverride.size;
            quantity = Number(productOverride.quantity || 0);
          }
          if (quantity <= 0) continue;

          const unitPrice = await getProductSizePrice(item.product_id, size);
          expectedNormalItems.push({
            delivery_id: delivery.id,
            product_id: item.product_id,
            quantity,
            size,
            unit_price: unitPrice,
            total_price: quantity * unitPrice,
            is_extra: false,
          });
        }

        const {
          data: existingNormalItems,
          error: normalItemsCheckError,
        } = await supabaseAdmin
          .from("subscription_delivery_items")
          .select("id, product_id, size")
          .eq("delivery_id", delivery.id)
          .eq("is_extra", false);

        if (normalItemsCheckError) throw normalItemsCheckError;

        const existingKeys = new Set(
          (existingNormalItems || []).map((item) =>
            `${item.product_id}::${String(item.size || "").trim().toLowerCase()}`
          )
        );
        const missingNormalItems = expectedNormalItems.filter((item) =>
          !existingKeys.has(
            `${item.product_id}::${String(item.size || "").trim().toLowerCase()}`
          )
        );

        // Before adding any missing normal items, prepaid must cover their full cost.
        if (isPrepaid && missingNormalItems.length > 0) {
          const {
            data: wallet,
            error: walletError,
          } = await supabaseAdmin
            .from("wallet_accounts")
            .select("balance, status")
            .eq("customer_id", subscription.customer_id)
            .maybeSingle();

          if (walletError) throw walletError;
          const walletBalance = wallet?.status === "Active"
            ? Number(wallet.balance)
            : 0;
          const missingItemsAmount = missingNormalItems.reduce(
            (sum, item) => sum + Number(item.total_price || 0),
            0
          );

          console.log("PREPAID WALLET CHECK FOR MISSING NORMAL ITEMS:", {
            subscriptionId: subscription.id,
            walletBalance,
            missingItemsAmount,
            missingItemsCount: missingNormalItems.length,
          });

          if (
            !Number.isFinite(walletBalance) ||
            missingItemsAmount <= 0 ||
            walletBalance < missingItemsAmount
          ) {
            const { error: pauseError } = await supabaseAdmin
              .from("subscriptions")
              .update({
                status: "Paused",
                is_paused: true,
                updated_at: new Date().toISOString(),
              })
              .eq("id", subscription.id);

            if (pauseError) throw pauseError;
            console.log("SKIPPED: prepaid wallet cannot cover missing normal items.");
            skipped++;
            continue;
          }
        }

        if (missingNormalItems.length > 0) {
          const { error: itemError } = await supabaseAdmin
            .from("subscription_delivery_items")
            .insert(missingNormalItems);
          if (itemError) throw itemError;
        }
      }

      // 9. Add approved extra milk, avoiding duplicates
      for (const request of extraMilkRequests || []) {
        const {
          data: existingExtraItem,
          error: existingExtraError,
        } = await supabaseAdmin
          .from("subscription_delivery_items")
          .select("id")
          .eq("delivery_id", delivery.id)
          .eq("extra_milk_request_id", request.id)
          .maybeSingle();

        if (existingExtraError) throw existingExtraError;

        if (existingExtraItem) {
          console.log(
            "EXTRA MILK ALREADY ADDED:",
            request.id
          );
          continue;
        }

        const quantity = Number(request.quantity || 0);

        if (quantity <= 0) continue;

        const unitPrice = await getProductSizePrice(
          request.product_id,
          request.size
        );

        const extraItem = {
          delivery_id: delivery.id,
          product_id: request.product_id,
          quantity,
          size: request.size,
          unit_price: unitPrice,
          total_price: quantity * unitPrice,
          is_extra: true,
          extra_milk_request_id: request.id,
        };

        const { error: insertExtraError } = await supabaseAdmin
          .from("subscription_delivery_items")
          .insert(extraItem);

        if (insertExtraError) throw insertExtraError;

        console.log("EXTRA MILK ADDED:", request.id);
      }

      console.log(
        "DELIVERY PROCESSING COMPLETE:",
        delivery.id
      );
    } catch (subscriptionError) {
      console.error(
        "DELIVERY GENERATION FAILED FOR SUBSCRIPTION:",
        subscription.id,
        subscriptionError
      );

      // Stop the job on unexpected database/service errors.
      throw subscriptionError;
    }
  }

  return {
    created,
    updated,
    skipped,
  };
}


function shouldGenerateDelivery(subscription, today) {
  console.log("----- ELIGIBILITY CHECK -----");

  const todayDate = new Date(`${today}T00:00:00`);

  const startDate = subscription.start_date
    ? new Date(`${subscription.start_date}T00:00:00`)
    : null;

  // Both ONLINE and COD must respect subscription start date.
  if (startDate && todayDate < startDate) {
    console.log("Before subscription start date");
    return false;
  }

  // Both ONLINE and COD must respect subscription end date.
  if (
    subscription.end_date &&
    todayDate > new Date(`${subscription.end_date}T00:00:00`)
  ) {
    console.log("Subscription ended");
    return false;
  }

  // Respect pause settings for both payment methods.
  if (
    subscription.is_paused &&
    subscription.pause_from &&
    subscription.pause_to
  ) {
    const pauseFrom = new Date(
      `${subscription.pause_from}T00:00:00`
    );

    const pauseTo = new Date(
      `${subscription.pause_to}T00:00:00`
    );

    if (todayDate >= pauseFrom && todayDate <= pauseTo) {
      console.log("Subscription paused");
      return false;
    }
  }

  const frequency = String(
    subscription.frequency || "Daily"
  )
    .trim()
    .toLowerCase();

  switch (frequency) {
    case "daily":
      return true;

    case "alternate":
    case "alternate day":
    case "alternate days": {
      if (!startDate) return false;

      const diffDays = Math.floor(
        (todayDate.getTime() - startDate.getTime()) /
          (1000 * 60 * 60 * 24)
      );

      return diffDays % 2 === 0;
    }

    case "weekly":
      if (!startDate) return false;
      return todayDate.getDay() === startDate.getDay();

    default:
      return true;
  }
}


async function generateDeliveryNumber() {

  const { count } = await supabaseAdmin
    .from("subscription_deliveries")
    .select("*", {
      count: "exact",
      head: true,
    });

  return `SDL${String((count || 0) + 1).padStart(6, "0")}`;
}


export async function assignSubscriptionDeliveryService(
  id,
  deliveryBoyId
) {
  const { data: delivery, error: deliveryError } =
    await supabaseAdmin
      .from("subscription_deliveries")
      .select(`
        id,
        delivery_number,
        delivery_date,
        status,
        customer_id,
        subscription_id,
        subscription_delivery_items (
          quantity,
          unit_price,
          total_price
        ),
        subscriptions (
          payment_method
        )
      `)
      .eq("id", id)
      .single();

  if (deliveryError) throw deliveryError;

  const previousStatus = String(delivery.status || "").trim();
  const paymentMethod = String(
    delivery.subscriptions?.payment_method || ""
  ).trim().toLowerCase();

  const isPrepaid =
    paymentMethod === "online" ||
    paymentMethod === "prepaid";

  if (isPrepaid) {
    const requiredAmount = (
      delivery.subscription_delivery_items || []
    ).reduce((sum, item) => {
      const itemTotal = Number(
        item.total_price ??
          Number(item.quantity || 0) *
            Number(item.unit_price || 0)
      );

      return sum + itemTotal;
    }, 0);

    const { data: wallet, error: walletError } =
      await supabaseAdmin
        .from("wallet_accounts")
        .select("balance, status")
        .eq("customer_id", delivery.customer_id)
        .maybeSingle();

    if (walletError) throw walletError;

    const balance =
      wallet?.status === "Active"
        ? Number(wallet.balance)
        : 0;

    if (
      !wallet ||
      !Number.isFinite(balance) ||
      requiredAmount <= 0 ||
      balance < requiredAmount
    ) {
      const { error: pauseError } = await supabaseAdmin
        .from("subscriptions")
        .update({
          status: "Paused",
          is_paused: true,
          updated_at: new Date().toISOString(),
        })
        .eq("id", delivery.subscription_id);

      if (pauseError) throw pauseError;

      throw new Error(
        `Delivery not assigned: wallet balance ₹${balance.toFixed(2)}, ` +
        `required ₹${requiredAmount.toFixed(2)}. Recharge required.`
      );
    }
  }

  const { data, error } = await supabaseAdmin
    .from("subscription_deliveries")
    .update({
      delivery_boy_id: deliveryBoyId,
      status: "Assigned",
      assigned_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select("id, delivery_number, delivery_date, customer_id, status, delivery_boy_id")
    .single();

  if (error) throw error;

  if (previousStatus !== "Assigned") {
    try {
      await notifyCustomerDeliveryStatusChange({
        customerId: data.customer_id,
        deliveryId: data.id,
        deliveryNumber: data.delivery_number,
        deliveryDate: data.delivery_date,
        status: data.status,
      });
    } catch (notificationError) {
      console.error(
        "WhatsApp notification after subscription assignment failed:",
        notificationError?.message || notificationError
      );
    }
  }

  return data;
}


export async function getCustomerDeliverySummaryService(customerId) {
  const { data, error } = await supabaseAdmin
    .from("subscription_deliveries")
    .select("status")
    .eq("customer_id", customerId);

  if (error) throw error;

  const summary = {
    total: data.length,
    delivered: 0,
    outForDelivery: 0,
    assigned: 0,
    pending: 0,
    skipped: 0,
    cancelled: 0,
  };

  data.forEach((item) => {
    switch ((item.status || "").toLowerCase()) {
      case "delivered":
        summary.delivered++;
        break;

      case "out for delivery":
        summary.outForDelivery++;
        break;

      case "assigned":
        summary.assigned++;
        break;

      case "pending":
        summary.pending++;
        break;

      case "skipped":
        summary.skipped++;
        break;

      case "cancelled":
        summary.cancelled++;
        break;
    }
  });

  summary.remaining =
    summary.pending +
    summary.assigned +
    summary.outForDelivery;

  return summary;
}
export async function bulkAssignSubscriptionDeliveriesService(
  deliveryIds,
  deliveryBoyId
) {
  const { data: beforeRows, error: beforeError } = await supabaseAdmin
    .from("subscription_deliveries")
    .select("id, status")
    .in("id", deliveryIds);

  if (beforeError) throw beforeError;

  const previousStatusById = new Map(
    (beforeRows || []).map((row) => [String(row.id), row.status])
  );

  const { data, error } = await supabaseAdmin
    .from("subscription_deliveries")
    .update({
      delivery_boy_id: deliveryBoyId,
      status: "Assigned",
      assigned_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .in("id", deliveryIds)
    .select(`
      id,
      delivery_number,
      delivery_date,
      customer_id,
      delivery_boy_id,
      status,
      customers(
        id,
        full_name,
        phone
      ),
      delivery_boys(
        id,
        full_name,
        phone
      )
    `);

  if (error) throw error;

  // Notify each customer only when that delivery newly changes to Assigned.
  for (const delivery of data || []) {
    const previousStatus = previousStatusById.get(String(delivery.id));

    if (String(previousStatus || "").trim() === "Assigned") continue;

    try {
      await notifyCustomerDeliveryStatusChange({
        customerId: delivery.customer_id,
        deliveryId: delivery.id,
        deliveryNumber: delivery.delivery_number,
        deliveryDate: delivery.delivery_date,
        status: delivery.status,
      });
    } catch (notificationError) {
      console.error(
        `WhatsApp notification failed for bulk-assigned delivery ${delivery.id}:`,
        notificationError?.message || notificationError
      );
    }
  }

  return data;
}

/* ==========================================================
   AUTO EXPIRE SUBSCRIPTIONS
   ========================================================== */



export async function expireSubscriptionsService() {
  const today = getIndiaToday();

  console.log("=================================");
  console.log("AUTO EXPIRY CHECK");
  console.log("Today:", today);

  // Find ALL Active subscriptions whose end date has passed.
  // This applies to both ONLINE and COD.
  const {
    data: subscriptions,
    error: fetchError,
  } = await supabaseAdmin
    .from("subscriptions")
    .select("id, customer_id, start_date, end_date, payment_method")
    .eq("status", "Active")
    .lt("end_date", today);

  if (fetchError) throw fetchError;

  if (!subscriptions || subscriptions.length === 0) {
    console.log("AUTO EXPIRY: No expired subscriptions.");
    return [];
  }

  const expiredIds = subscriptions.map(
    (subscription) => subscription.id
  );

  const { data, error } = await supabaseAdmin
    .from("subscriptions")
    .update({
      status: "Expired",
      updated_at: new Date().toISOString(),
    })
    .in("id", expiredIds)
    .eq("status", "Active")
    .select("id, customer_id, start_date, end_date, status");

  if (error) throw error;

  console.log(
    `AUTO EXPIRY: ${data?.length || 0} subscription(s) expired.`
  );

  return data || [];
}


// ==========================================================
// DELIVERY SIZE OVERRIDES
// ==========================================================

const ALLOWED_OVERRIDE_SIZES = [
  "500ml",
  "1L",
  "2L",
  "3L",
  "5L",
];

function validateDeliveryOverrideSize(size) {
  if (!ALLOWED_OVERRIDE_SIZES.includes(size)) {
    throw new Error(
      `Invalid delivery size "${size}". Allowed sizes: ${ALLOWED_OVERRIDE_SIZES.join(", ")}`
    );
  }
}


// ==========================================================
// GET DELIVERY OVERRIDES
// ==========================================================

export async function getSubscriptionDeliveryOverridesService(
  subscriptionId
) {
  if (!subscriptionId) {
    throw new Error("Subscription ID is required");
  }

  const { data, error } = await supabaseAdmin
    .from("subscription_delivery_overrides")
    .select(`
      id,
      subscription_id,
      product_id,
      delivery_date,
      size,
      quantity,
      status,
      created_at,
      updated_at,
      products (
        id,
        name
      )
    `)
    .eq("subscription_id", subscriptionId)
    .order("delivery_date", {
      ascending: true,
    });

  if (error) {
    throw error;
  }

  return data || [];
}


// ==========================================================
// SAVE PRODUCT-SPECIFIC DELIVERY OVERRIDES
// ==========================================================

export async function saveSubscriptionDeliveryOverridesService(
  subscriptionId,
  overrides
) {
  if (!subscriptionId) {
    throw new Error("Subscription ID is required");
  }

  const rangeRequest = overrides && !Array.isArray(overrides) &&
    overrides.start_date && overrides.end_date && overrides.product_id;
  if (!rangeRequest && (!Array.isArray(overrides) || overrides.length === 0)) {
    throw new Error("No delivery overrides provided");
  }

  // Verify subscription and its subscribed products.
  const {
    data: subscription,
    error: subscriptionError,
  } = await supabaseAdmin
    .from("subscriptions")
    .select(`
      id,
      status,
      start_date,
      end_date,
      subscription_items (
        product_id
      )
    `)
    .eq("id", subscriptionId)
    .single();

  if (subscriptionError) {
    throw subscriptionError;
  }

  if (!subscription) {
    throw new Error("Subscription not found");
  }

  if (subscription.status !== "Active") {
    throw new Error(
      "Only active subscriptions can have delivery overrides"
    );
  }

  const subscribedProductIds = new Set(
    (subscription.subscription_items || []).map(
      (item) => item.product_id
    )
  );

  let overridesToSave = overrides;
  if (rangeRequest) {
    const startDate = String(overrides.start_date).trim();
    const endDate = String(overrides.end_date).trim();
    const productId = String(overrides.product_id).trim();
    const size = String(overrides.size || "").trim();
    const quantity = Number(overrides.quantity);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) {
      throw new Error("Select a valid From date and To date");
    }
    if (!subscribedProductIds.has(productId)) {
      throw new Error("Selected product is not part of this subscription");
    }
    validateDeliveryOverrideSize(size);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error("Quantity must be a positive whole number");
    }
    if (subscription.start_date && startDate < subscription.start_date) {
      throw new Error("From date is before the subscription start date");
    }
    if (subscription.end_date && endDate > subscription.end_date) {
      throw new Error("To date is after the subscription end date");
    }

    // Build one override row for each scheduled delivery date in the inclusive range.
    // Use the same eligibility function as delivery generation, including frequency and pause dates.
    const today = getIndiaToday();
    const expanded = [];
    const cursor = new Date(`${startDate}T12:00:00`);
    const last = new Date(`${endDate}T12:00:00`);
    while (cursor <= last) {
      const dateString = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
      if (dateString >= today && shouldGenerateDelivery(subscription, dateString)) {
        // Do not rewrite an existing delivery record; its delivery item pricing is already fixed.
        const { data: existingDelivery, error: existingDeliveryError } = await supabaseAdmin
          .from("subscription_deliveries")
          .select("id,status")
          .eq("subscription_id", subscriptionId)
          .eq("delivery_date", dateString)
          .maybeSingle();
        if (existingDeliveryError) throw existingDeliveryError;
        if (!existingDelivery) {
          expanded.push({
            delivery_date: dateString,
            product_id: productId,
            size,
            quantity,
          });
        }
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    if (!expanded.length) {
      throw new Error("No future scheduled delivery dates in the selected range are available to change. Choose future dates that have not already been generated.");
    }
    overridesToSave = expanded;
  }

  const seenKeys = new Set();

  const records = overridesToSave.map((override) => {
    const deliveryDate = String(
      override.delivery_date || ""
    ).trim();

    const productId = String(
      override.product_id || ""
    ).trim();

    const size = String(
      override.size || ""
    ).trim();

    const quantity = Number(override.quantity);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) {
      throw new Error(
        `Invalid delivery date: ${deliveryDate}`
      );
    }

    if (
      !productId ||
      !subscribedProductIds.has(productId)
    ) {
      throw new Error(
        `Product ${productId || "(missing)"} is not part of this subscription`
      );
    }

    validateDeliveryOverrideSize(size);

    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error(
        `Invalid quantity for ${deliveryDate}`
      );
    }

    if (
      subscription.start_date &&
      deliveryDate < subscription.start_date
    ) {
      throw new Error(
        `Override date ${deliveryDate} is before subscription start date`
      );
    }

    if (
      subscription.end_date &&
      deliveryDate > subscription.end_date
    ) {
      throw new Error(
        `Override date ${deliveryDate} is after subscription end date`
      );
    }

    const uniqueKey = `${deliveryDate}:${productId}`;

    if (seenKeys.has(uniqueKey)) {
      throw new Error(
        `Duplicate override for product ${productId} on ${deliveryDate}`
      );
    }

    seenKeys.add(uniqueKey);

    return {
      subscription_id: subscriptionId,
      product_id: productId,
      delivery_date: deliveryDate,
      size,
      quantity,
      status: "Scheduled",
      updated_at: new Date().toISOString(),
    };
  });

  const { data, error } = await supabaseAdmin
    .from("subscription_delivery_overrides")
    .upsert(records, {
      onConflict:
        "subscription_id,delivery_date,product_id",
    })
    .select();

  if (error) {
    throw error;
  }

  if (rangeRequest) {
    const unitPrice = await getProductSizePrice(
      String(overrides.product_id).trim(),
      String(overrides.size).trim()
    );
    return {
      overrides: data || [],
      pricing: {
        scheduled_delivery_count: records.length,
        size: String(overrides.size).trim(),
        quantity: Number(overrides.quantity),
        unit_price: unitPrice,
        estimated_total: records.length * Number(overrides.quantity) * unitPrice,
        note: "Estimate for selected-range deliveries; monthly bill should use actual generated delivery item totals.",
      },
    };
  }

  return data || [];
}


// ==========================================================
// DELETE ONE PRODUCT'S DELIVERY OVERRIDE
// ==========================================================

export async function deleteSubscriptionDeliveryOverrideService(
  subscriptionId,
  deliveryDate,
  productId
) {
  if (!subscriptionId) {
    throw new Error("Subscription ID is required");
  }

  if (!deliveryDate) {
    throw new Error("Delivery date is required");
  }

  if (!productId) {
    throw new Error("Product ID is required");
  }

  const { data, error } = await supabaseAdmin
    .from("subscription_delivery_overrides")
    .delete()
    .eq("subscription_id", subscriptionId)
    .eq("delivery_date", deliveryDate)
    .eq("product_id", productId)
    .select();

  if (error) {
    throw error;
  }

  return data || [];
}
export async function getPreviousUnconfirmedDeliveriesService() {
  const today = getIndiaToday();

  return await supabaseAdmin
    .from("subscription_deliveries")
    .select(`
      *,
      customers(
        id,
        full_name,
        phone
      ),
      addresses(
        house_no,
        street,
        area,
        city,
        state,
        pincode
      ),
      delivery_boys(
        id,
        full_name,
        phone
      ),
      subscription_delivery_items(
        *,
        products(
          id,
          size,
          name,
          image
        )
      )
    `)
    .lt("delivery_date", today)
    .in("status", ["Assigned", "Out for Delivery"])
    .not("delivery_boy_id", "is", null)
    .order("delivery_date", { ascending: false })
    .order("created_at", { ascending: false });
}


// ==========================================================
// ADMIN: GET ALL CUSTOMER DELIVERY OVERRIDES
// ==========================================================
export async function getAllSubscriptionDeliveryOverridesService() {
  const { data: overrides, error: overrideError } = await supabaseAdmin
    .from("subscription_delivery_overrides")
    .select("id, subscription_id, product_id, delivery_date, size, quantity, status, created_at, updated_at")
    .order("delivery_date", { ascending: true });

  if (overrideError) throw overrideError;
  if (!overrides?.length) return [];

  const subscriptionIds = [...new Set(overrides.map((row) => row.subscription_id).filter(Boolean))];
  const productIds = [...new Set(overrides.map((row) => row.product_id).filter(Boolean))];

  const [subscriptionsResult, productsResult] = await Promise.all([
    supabaseAdmin
      .from("subscriptions")
      .select("id, customer_id, status, start_date, end_date, customers(id, full_name, phone)")
      .in("id", subscriptionIds),
    supabaseAdmin
      .from("products")
      .select("id, name")
      .in("id", productIds),
  ]);

  if (subscriptionsResult.error) throw subscriptionsResult.error;
  if (productsResult.error) throw productsResult.error;

  const subscriptionsById = new Map(
    (subscriptionsResult.data || []).map((row) => [String(row.id), row])
  );
  const productsById = new Map(
    (productsResult.data || []).map((row) => [String(row.id), row])
  );

  return overrides.map((row) => {
    const subscription = subscriptionsById.get(String(row.subscription_id));
    return {
      ...row,
      customer_id: subscription?.customer_id || null,
      customers: subscription?.customers || null,
      subscription: subscription
        ? {
            id: subscription.id,
            status: subscription.status,
            start_date: subscription.start_date,
            end_date: subscription.end_date,
          }
        : null,
      products: productsById.get(String(row.product_id)) || null,
    };
  });
}
