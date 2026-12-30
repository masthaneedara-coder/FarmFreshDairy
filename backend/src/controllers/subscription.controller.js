import { supabaseAdmin } from "../config/supabase.js";
import razorpay from "../config/razorpay.js";
import {
  createSubscriptionService,
  getCustomerSubscriptionService,
  getSubscriptionHistoryService,
  getBillingSummaryService,
  getUpcomingDeliveryService,
  getSubscriptionByIdService,
  updateSubscriptionService,
  updateSubscriptionItemService,
  updateSubscriptionStatusService,
  deleteSubscriptionService,
  renewSubscriptionService,
    pauseSubscriptionService,
  resumeSubscriptionService,
} from "../services/subscription.service.js";
import {
  generateTodayDeliveriesService,
  expireSubscriptionsService,
} from "../services/subscriptionDelivery.service.js";
import {
  getSubscriptionDeliverySummaryService,
} from "../services/subscription.service.js";
import {
  createSubscriptionRenewalLinkService,
  getSubscriptionRenewalLinkService,
  markSubscriptionRenewalLinkUsedService,
} from "../services/subscriptionRenewalLink.service.js";
import {
  createSubscriptionManageLinkService,
  getSubscriptionManageLinkService,
} from "../services/subscriptionManageLink.service.js";



/* ==========================================================
   Create Subscription
========================================================== */

export async function createSubscription(req, res) {
  try {
    const { data, error } =
      await createSubscriptionService(req.body);

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(201).json({
      success: true,
      subscription: data,
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   Active Subscription
========================================================== */

export async function getCustomerSubscription(req, res) {
  try {
    const { customerId } = req.params;

    const { data, error } =
      await getCustomerSubscriptionService(customerId);

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.json({
      success: true,
      subscription: data,
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   Subscription History
========================================================== */

export async function getSubscriptionHistory(req, res) {
  try {
    const { customerId } = req.params;

    const { data, error } =
      await getSubscriptionHistoryService(customerId);

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.json({
      success: true,
      subscriptions: data,
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   Billing Summary
========================================================== */

export async function getBillingSummary(req, res) {
  try {
    const { customerId } = req.params;

    const { data, error } =
      await getBillingSummaryService(customerId);

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.json({
      success: true,
      billing: data,
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   Upcoming Delivery
========================================================== */

export async function getUpcomingDelivery(req, res) {
  try {
    const { customerId } = req.params;

    const { data, error } =
      await getUpcomingDeliveryService(customerId);

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.json({
      success: true,
      delivery: data,
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   Get By ID
========================================================== */

export async function getSubscriptionById(req, res) {
  try {
    const { id } = req.params;

    const { data, error } =
      await getSubscriptionByIdService(id);

    if (error) {
      return res.status(404).json({
        success: false,
        message: error.message,
      });
    }

    return res.json({
      success: true,
      subscription: data,
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   Update Subscription
========================================================== */

export async function updateSubscription(req, res) {
  try {
    const { id } = req.params;

    const {
      quantity,
      size,
      delivery_time,
      address_id,
      total_amount,
    } = req.body;

    const { data, error } =
      await updateSubscriptionService(id, {
        delivery_time,
        address_id,
        total_amount,
        updated_at: new Date().toISOString(),
        
      });
      console.log("Update Result:", { data, error });

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    await updateSubscriptionItemService(id, {
      quantity,
      size,
    });

    return res.json({
      success: true,
      subscription: data,
    });

  } catch (err) {
    console.error("Update Subscription Error:", err);
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   Update Status
========================================================== */

export async function updateSubscriptionStatus(req, res) {
  try {
    const { id } = req.params;
    const { status } = req.body;

    const { data, error } =
      await updateSubscriptionStatusService(id, status);

    if (error) {
       console.error("Update Status Error:", error);
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.json({
      success: true,
      subscription: data,
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   Delete
========================================================== */

export async function deleteSubscription(req, res) {
  try {
    const { id } = req.params;

    const { error } =
      await deleteSubscriptionService(id);

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.json({
      success: true,
      message: "Subscription deleted.",
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}
/* ==========================================================
   Renew Subscription
========================================================== */

export async function renewSubscription(req, res) {
  try {
    const { id } = req.params;

    const {
      end_date,
      total_amount,

      // Payment details
      payment_method,
      payment_status,
      payment_date,
      payment_reference,
      payment_amount,

      // Optional billing details
      subtotal,
      discount,
      gst,
      gst_percent,
    } = req.body;

    const {
      data,
      billing,
      error,
    } = await renewSubscriptionService(
      id,
      end_date,
      total_amount,
      {
        payment_method,
        payment_status,
        payment_date,
        payment_reference,
        payment_amount,

        subtotal,
        discount,
        gst,
        gst_percent,
      }
    );

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.json({
      success: true,

      subscription: data,

      billing,
    });

  } catch (err) {
    console.error(
      "Renew Subscription Error:",
      err
    );

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}
export async function generateTodayDeliveriesController(req, res) {
  try {
    // ==========================================
    // AUTO EXPIRE OLD SUBSCRIPTIONS FIRST
    // ==========================================
    const expiredSubscriptions =
      await expireSubscriptionsService();

    console.log(
      `Auto expiry completed: ${expiredSubscriptions.length} subscription(s) expired.`
    );

    // ==========================================
    // THEN GENERATE TODAY'S DELIVERIES
    // ==========================================
    const result =
      await generateTodayDeliveriesService();

    return res.json({
      success: true,
      expired: expiredSubscriptions.length,
      generated: result.created.length,
      skipped: result.skipped,
      deliveries: result.created,
    });

  } catch (err) {
    console.error(
      "Generate Today Deliveries Error:",
      err
    );

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
}
export async function getSubscriptionDeliverySummary(
  req,
  res
) {
  try {

    const { id } = req.params;

    const summary =
      await getSubscriptionDeliverySummaryService(id);

    res.json({
      success: true,
      summary,
    });

  } catch (err) {

    console.error(err);

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }
}
export async function pauseSubscription(req, res) {

  try {

    const { id } = req.params;

    const {
      pause_from,
      pause_to,
    } = req.body;

    if (!pause_from || !pause_to) {
      return res.status(400).json({
        success: false,
        message: "Pause From and Pause To are required.",
      });
    }

    // Load subscription FIRST
    const { data: currentSubscription, error } =
      await getSubscriptionByIdService(id);

    if (error || !currentSubscription) {
      return res.status(404).json({
        success: false,
        message: "Subscription not found",
      });
    }

    const from = new Date(pause_from);
    const to = new Date(pause_to);
    const today = new Date();

    today.setHours(0, 0, 0, 0);

    const endDate = new Date(currentSubscription.end_date);

    if (from < today) {
      return res.status(400).json({
        success: false,
        message: "Pause From cannot be before today.",
      });
    }

    if (to < from) {
      return res.status(400).json({
        success: false,
        message: "Pause To cannot be earlier than Pause From.",
      });
    }

    if (to > endDate) {
      return res.status(400).json({
        success: false,
        message: "Pause period exceeds subscription end date.",
      });
    }

    const subscription =
      await pauseSubscriptionService(
        id,
        pause_from,
        pause_to
      );

    return res.json({
      success: true,
      message: "Subscription paused successfully.",
      subscription,
    });

  } catch (err) {

    console.error(err);

    return res.status(500).json({
      success: false,
      message: err.message,
    });

  }
}
export async function resumeSubscription(req, res) {

  try {

    const { id } = req.params;

    const subscription =
      await resumeSubscriptionService(id);

    res.json({
      success: true,
      message: "Subscription resumed successfully.",
      subscription,
    });

  } catch (err) {

    console.error(err);

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }

}
/* ==========================================================
   CREATE CUSTOMER RENEWAL LINK
   ADMIN ONLY
========================================================== */

export async function createRenewalLink(req, res) {
  try {
    const { id } = req.params;
    const { durationMonths } = req.body;

    const result =
      await createSubscriptionRenewalLinkService(
        id,
        durationMonths
      );

    return res.json({
      success: true,
      renewalUrl: result.renewalUrl,
      durationMonths: result.durationMonths,
      expiresAt: result.expiresAt,
    });

  } catch (err) {
    console.error("Create Renewal Link Error:", err);

    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }
}


/* ==========================================================
   GET PUBLIC RENEWAL DETAILS
========================================================== */

export async function getRenewalLinkDetails(
  req,
  res
) {
  try {
    const { token } = req.params;

    const result =
      await getSubscriptionRenewalLinkService(
        token
      );

    const subscription =
      result.subscription;

    const item =
      subscription.subscription_items?.[0];

    const product =
      item?.products;
      

    const customer =
      subscription.customers;

    return res.json({
      success: true,

      subscription: {
        id: subscription.id,
        customer_id: subscription.customer_id,

        customerName:
          customer?.full_name || "Customer",

        phone:
          customer?.phone || "",

        product:
          product?.name || "Milk",

        size:
          item?.size || "",

        quantity:
          Number(item?.quantity || 1),

        deliveryTime:
          subscription.delivery_time || "Morning",

        startDate:
          subscription.start_date,

        endDate:
          subscription.end_date,

       amount:
          Number(subscription.total_amount || 0),

        durationMonths:
          Number(result.durationMonths || 1),

        renewalAmount:
          Number(
            (
              Number(subscription.total_amount || 0) *
              Number(result.durationMonths || 1)
            ).toFixed(2)
          ),

        paymentMethod:
          subscription.payment_method || "COD",

        paymentStatus:
          subscription.payment_status || "Pending",

        status:
          subscription.status,

        isPaused:
          subscription.is_paused === true,

        address:
          subscription.addresses || null,
      },

      expiresAt:
        result.expiresAt,
    });

  } catch (err) {
    console.error(
      "Get Renewal Link Error:",
      err
    );

    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }
}


export async function createRenewalPaymentOrder(req, res) {
  try {
    const { token } = req.params;

    // 1. Validate renewal link.
    const result = await getSubscriptionRenewalLinkService(token);

    if (!result?.subscription || !result?.linkId) {
      return res.status(400).json({
        success: false,
        message: "Renewal link is invalid or unavailable.",
      });
    }

    const subscription = result.subscription;
    const linkId = result.linkId;
    const renewalKey = String(linkId);

    const status = String(subscription.status || "")
      .trim()
      .toLowerCase();

    if (["stopped", "cancelled", "canceled", "deleted"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "This subscription cannot be renewed.",
      });
    }

    const durationMonths = Number(result.durationMonths);
const monthlyAmount = Number(subscription.total_amount);

if (![1, 3, 6, 9, 12].includes(durationMonths)) {
  return res.status(400).json({
    success: false,
    message: "Invalid renewal duration.",
  });
}

if (!Number.isFinite(monthlyAmount) || monthlyAmount <= 0) {
  return res.status(400).json({
    success: false,
    message: "Invalid monthly subscription amount.",
  });
}

const amount = Number(
  (monthlyAmount * durationMonths).toFixed(2)
);
    const customerId = subscription.customer_id;
    const keyId = process.env.RAZORPAY_KEY_ID;

    if (!customerId) {
      return res.status(400).json({
        success: false,
        message: "Subscription customer was not found.",
      });
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid subscription amount.",
      });
    }

    if (!keyId) {
      throw new Error("Razorpay is not configured.");
    }

    // 2. Read the existing intent for this renewal key.
    const findIntent = async () => {
      const { data, error } = await supabaseAdmin
        .from("payment_intents")
        .select("*")
        .eq("renewal_key", renewalKey)
        .maybeSingle();

      if (error) throw error;
      return data;
    };

    const sendExistingOrder = (intent) => {
      const intentStatus = String(intent.status || "")
        .trim()
        .toUpperCase();

      if (intentStatus === "PAID" || intent.razorpay_payment_id) {
        return res.status(409).json({
          success: false,
          message:
            "Payment may already have been recorded. Check payment and renewal status before retrying.",
        });
      }
      const existingAmount = Number(intent.amount);

if (
  !Number.isFinite(existingAmount) ||
  Math.abs(existingAmount - amount) > 0.009
) {
  return res.status(409).json({
    success: false,
    message:
      "An existing payment attempt has a different amount. Please reconcile or cancel it before creating a new renewal payment.",
  });
}

      if (
        intentStatus === "CREATED" &&
        intent.razorpay_order_id
      ) {
        return res.status(200).json({
          success: true,
          order: {
            id: intent.razorpay_order_id,
            amount: Math.round(Number(intent.amount) * 100),
            currency: intent.currency || "INR",
          },
          intent_id: intent.id,
          amount: Number(intent.amount),
          currency: intent.currency || "INR",
          key: keyId,
        });
      }

      return res.status(409).json({
        success: false,
        message:
          "A previous payment attempt needs reconciliation before retrying.",
      });
    };

    let intent = await findIntent();

    if (intent) {
      return sendExistingOrder(intent);
    }

    // 3. Insert one intent. The unique renewal_key index protects
    // against two requests inserting the same key concurrently.
    const { data: insertedIntent, error: insertError } =
      await supabaseAdmin
        .from("payment_intents")
        .insert({
          customer_id: customerId,
          subscription_id: subscription.id,
          amount,
          currency: "INR",
          status: "CREATED",
          renewal_key: renewalKey,
          checkout_payload: {
            flow: "SUBSCRIPTION_RENEWAL",
            subscription_id: subscription.id,
            renewal_link_id: linkId,
            renewal_key: renewalKey,
          },
        })
        .select("*")
        .single();

    if (insertError) {
      // Another request may have inserted the same renewal intent.
      // Re-read and reuse it rather than blindly creating another order.
      console.error("Renewal intent insert failed:", insertError);

      intent = await findIntent();

      if (intent) {
        return sendExistingOrder(intent);
      }

      throw insertError;
    }

    intent = insertedIntent;

    // 4. Create the Razorpay order only for the intent we inserted.
    // If this call times out, the order may still have been created
    // remotely. Keep the intent and require reconciliation.
    let order;

    try {
      order = await razorpay.orders.create({
        amount: Math.round(amount * 100),
        currency: "INR",
        receipt: `renew_${renewalKey.replace(/-/g, "").slice(0, 20)}`,
        notes: {
          customer_id: String(customerId),
          payment_intent_id: String(intent.id),
          renewal_link_id: String(linkId),
          renewal_key: renewalKey,
        },
      });
    } catch (orderError) {
      console.error("Razorpay order creation failed:", orderError);

      return res.status(502).json({
        success: false,
        message:
          "Razorpay order creation could not be confirmed. Do not retry payment until the order is reconciled.",
      });
    }

    // 5. Save the order ID only against this intent.
    const { data: updatedIntent, error: updateError } =
      await supabaseAdmin
        .from("payment_intents")
        .update({
          razorpay_order_id: order.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", intent.id)
        .is("razorpay_order_id", null)
        .select("id, razorpay_order_id")
        .maybeSingle();

    if (updateError || !updatedIntent) {
      console.error("Saving Razorpay order failed:", updateError);

      // Check whether the order ID was saved despite an uncertain response.
      const { data: latestIntent, error: rereadError } =
        await supabaseAdmin
          .from("payment_intents")
          .select("id, razorpay_order_id, status, razorpay_payment_id")
          .eq("id", intent.id)
          .maybeSingle();

      if (rereadError) {
        console.error("Rechecking renewal intent failed:", rereadError);
      }

      if (latestIntent?.razorpay_order_id === order.id) {
        // The save succeeded; the response may simply have been lost.
        return res.status(201).json({
          success: true,
          order: {
            id: order.id,
            amount: order.amount,
            currency: order.currency,
          },
          intent_id: intent.id,
          amount,
          currency: "INR",
          key: keyId,
        });
      }

      return res.status(500).json({
        success: false,
        message:
          "The Razorpay order was created but could not be confirmed against the payment intent. Do not retry payment until reconciled.",
      });
    }

    // 6. Return the existing frontend-compatible Checkout response.
    return res.status(201).json({
      success: true,
      order: {
        id: order.id,
        amount: order.amount,
        currency: order.currency,
      },
      intent_id: intent.id,
      amount,
      currency: "INR",
      key: keyId,
    });
  } catch (err) {
    console.error("Create Renewal Payment Order Error:", err);

    return res.status(500).json({
      success: false,
      message: "Unable to create renewal payment order.",
    });
  }
}



async function reconcileRenewalIntentForCOD(renewalKey) {
  const { data: intent, error } = await supabaseAdmin
    .from("payment_intents")
    .select("*")
    .eq("renewal_key", renewalKey)
    .maybeSingle();

  if (error) throw error;

  // No online payment intent exists. The database must still
  // validate the renewal link and prevent duplicate renewals.
  if (!intent) return;

  const intentStatus = String(intent.status || "").toUpperCase();

  // Never switch to COD if payment is recorded as successful.
  if (
    intentStatus === "PAID" ||
    intent.razorpay_payment_id
  ) {
    throw new Error(
      "Online payment is already completed. COD is unavailable."
    );
  }

  // Only allow intents whose state this function understands.
  if (!["CREATED", "FAILED", "CANCELLED"].includes(intentStatus)) {
    throw new Error(
      "The existing payment intent needs reconciliation. Please try again later."
    );
  }

  if (!intent.razorpay_order_id) {
    throw new Error(
      "The Razorpay order cannot be verified. Please try again later."
    );
  }

  // Check Razorpay directly. If either API call fails, fail closed.
  const order = await razorpay.orders.fetch(
    intent.razorpay_order_id
  );

  const payments = await razorpay.orders.fetchPayments(
    intent.razorpay_order_id
  );

  const attempts = Array.isArray(payments?.items)
    ? payments.items
    : [];

  const orderStatus = String(order.status || "").toLowerCase();
  const amountPaid = Number(order.amount_paid ?? 0);

  const paymentCaptured = attempts.some(
    (p) =>
      String(p.status || "").toLowerCase() === "captured" ||
      p.captured === true
  );

  // Never allow COD if any payment has succeeded.
  if (
    orderStatus === "paid" ||
    amountPaid > 0 ||
    paymentCaptured
  ) {
    throw new Error(
      "A successful online payment was detected. COD is unavailable."
    );
  }

  // An attempt that is still created or authorized is unresolved.
  const unresolved = attempts.some((p) =>
    ["created", "authorized"].includes(
      String(p.status || "").toLowerCase()
    )
  );

  if (unresolved) {
    throw new Error(
      "An online payment is still processing. Please wait and try again."
    );
  }

  // Safe fallback cases:
  // 1. No attempts, order is still created, and nothing was paid.
  // 2. Every recorded payment attempt failed and nothing was paid.
  const noAttemptsAndUnpaid =
    attempts.length === 0 &&
    orderStatus === "created" &&
    amountPaid === 0;

  const allAttemptsFailed =
    attempts.length > 0 &&
    attempts.every(
      (p) =>
        String(p.status || "").toLowerCase() === "failed"
    ) &&
    amountPaid === 0;

  if (!noAttemptsAndUnpaid && !allAttemptsFailed) {
    throw new Error(
      "The online payment is not confirmed as safe for COD. Please try again after verification."
    );
  }

  // Record the verified COD-fallback state using a conditional update.
  // If another request changed the intent concurrently, stop.
  const { data: updatedIntent, error: updateError } =
    await supabaseAdmin
      .from("payment_intents")
      .update({
        status: "CANCELLED",
        updated_at: new Date().toISOString(),
      })
      .eq("id", intent.id)
      .in("status", ["CREATED", "FAILED", "CANCELLED"])
      .is("razorpay_payment_id", null)
      .select("id, status")
      .maybeSingle();

  if (updateError) throw updateError;

  if (!updatedIntent) {
    throw new Error(
      "The payment state changed during verification. Please refresh and check the renewal status."
    );
  }

  console.info("Renewal online payment verified for COD fallback", {
    renewalKey,
    orderId: intent.razorpay_order_id,
    razorpayOrderStatus: orderStatus,
    paymentAttempts: attempts.length,
    fallbackIntentStatus: updatedIntent.status,
  });
}



/* ==========================================================
   CUSTOMER RENEW USING SECURE LINK
========================================================== */



export async function renewUsingLink(req, res) {
  try {
    const { token } = req.params;

    const paymentMethod = String(
      req.body?.paymentMethod || ""
    ).trim().toUpperCase();

    // 1. This endpoint handles COD only.
    if (paymentMethod !== "COD") {
      return res.status(400).json({
        success: false,
        message:
          "For online renewal, use the Razorpay payment flow.",
      });
    }

    // 2. Validate the renewal link.
    const result =
      await getSubscriptionRenewalLinkService(token);

    if (!result?.subscription || !result?.linkId) {
      return res.status(400).json({
        success: false,
        message: "Renewal link is invalid or unavailable.",
      });
    }

    const { subscription, linkId } = result;

    // 3. Validate subscription status.
    const status = String(subscription.status || "")
      .trim()
      .toLowerCase();

    if (
      ["stopped", "cancelled", "canceled", "deleted"].includes(
        status
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "This subscription cannot be renewed.",
      });
    }

    // 4. Validate amount.
    const totalAmount = Number(subscription.total_amount);

    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid subscription amount.",
      });
    }

    // 5. Reconcile any existing online payment intent.
    // This helper must verify Razorpay's actual state and must
    // fail closed if the order/payment status is unresolved.
    await reconcileRenewalIntentForCOD(String(linkId));

    // 6. Finalize COD renewal atomically in Supabase.
    const { data, error } = await supabaseAdmin.rpc(
      "finalize_subscription_renewal",
      {
        p_link_id: linkId,
        p_renewal_key: String(linkId),
        p_payment_method: "COD",
        p_payment_reference: null,
        p_payment_intent_id: null,
      }
    );

    if (error) {
      console.error(
        "COD renewal finalization failed:",
        error
      );

      return res.status(409).json({
        success: false,
        message:
          error.message ||
          "Unable to finalize COD renewal. Please verify the renewal status.",
      });
    }

    return res.json({
      success: true,
      message: "Subscription renewed successfully with COD.",
      renewal: data,
    });
  } catch (err) {
    console.error("Renew Using Link Error:", err);

    return res.status(409).json({
      success: false,
      message:
        err.message ||
        "Payment status could not be verified. Please do not retry payment yet.",
    });
  }
}

/* ==========================================================
   CREATE CUSTOMER MANAGEMENT LINK
   ADMIN ONLY - protect this route with admin authentication
========================================================== */

export async function createManageSubscriptionLink(req, res) {
  try {
    const { id } = req.params;

    const result =
      await createSubscriptionManageLinkService(id);

    return res.json({
      success: true,
      manageUrl: result.manageUrl,
      expiresAt: result.expiresAt,
    });
  } catch (err) {
    console.error("Create Management Link Error:", err);

    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   GET CUSTOMER SUBSCRIPTION USING MANAGEMENT TOKEN
========================================================== */

export async function getManageSubscriptionDetails(req, res) {
  try {
    const { token } = req.params;

    const result =
      await getSubscriptionManageLinkService(token);

    const subscription = result.subscription;
    const item = subscription.subscription_items?.[0];

    return res.json({
      success: true,
      expiresAt: result.expiresAt,
      subscription: {
        startDate: subscription.start_date,
        endDate: subscription.end_date,
        status: subscription.status,
        isPaused: subscription.is_paused === true,
        pauseFrom: subscription.pause_from || null,
        pauseTo: subscription.pause_to || null,
        deliveryTime: subscription.delivery_time,
        frequency: subscription.frequency,
        amount: Number(subscription.total_amount || 0),
        paymentMethod: subscription.payment_method,
        paymentStatus: subscription.payment_status,
        product: item?.products?.name || "Milk",
        size: item?.size || "",
        quantity: Number(item?.quantity || 1),
      },
    });
  } catch (err) {
    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   PAUSE SUBSCRIPTION USING MANAGEMENT TOKEN
========================================================== */

export async function pauseSubscriptionUsingManageLink(req, res) {
  try {
    const { token } = req.params;
    const { pause_from, pause_to } = req.body;

    if (!pause_from || !pause_to) {
      return res.status(400).json({
        success: false,
        message: "Pause From and Pause To are required.",
      });
    }

    // Validate the secure token first.
    const result = await getSubscriptionManageLinkService(token);
    const subscription = result.subscription;
    const currentStatus = String(subscription.status || "")
        .trim()
        .toLowerCase();

      if (currentStatus !== "active" || subscription.is_paused === true) {
        return res.status(400).json({
          success: false,
          message: "Only active subscriptions can be paused.",
        });
      }

    const from = new Date(`${pause_from}T00:00:00.000Z`);
    const to = new Date(`${pause_to}T00:00:00.000Z`);
    const endDate = new Date(`${subscription.end_date}T00:00:00.000Z`);

    const today = new Date(
      new Date().toLocaleDateString("en-CA", {
        timeZone: "Asia/Kolkata",
      }) + "T00:00:00.000Z"
    );

    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(pause_from) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(pause_to)
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide valid pause dates.",
      });
    }

    // if (subscription.is_paused) {
    //   return res.status(400).json({
    //     success: false,
    //     message: "This subscription is already paused.",
    //   });
    // }

    if (from < today) {
      return res.status(400).json({
        success: false,
        message: "Pause From cannot be before today.",
      });
    }

    if (to < from) {
      return res.status(400).json({
        success: false,
        message: "Pause To cannot be earlier than Pause From.",
      });
    }

    if (to > endDate) {
      return res.status(400).json({
        success: false,
        message: "Pause period exceeds subscription end date.",
      });
    }

    const updatedSubscription = await pauseSubscriptionService(
      subscription.id,
      pause_from,
      pause_to
    );

    return res.json({
      success: true,
      message: "Subscription paused successfully.",
      subscription: updatedSubscription,
    });
  } catch (err) {
    console.error("Pause Using Management Link Error:", err);

    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }
}

/* ==========================================================
   RESUME SUBSCRIPTION USING MANAGEMENT TOKEN
========================================================== */

export async function resumeSubscriptionUsingManageLink(req, res) {
  try {
    const { token } = req.params;

    // Validate the secure token first.
    const result = await getSubscriptionManageLinkService(token);
    const subscription = result.subscription;

    if (!subscription.is_paused) {
      return res.status(400).json({
        success: false,
        message: "This subscription is not currently paused.",
      });
    }

    const updatedSubscription =
      await resumeSubscriptionService(subscription.id);

    return res.json({
      success: true,
      message: "Subscription resumed successfully.",
      subscription: updatedSubscription,
    });
  } catch (err) {
    console.error("Resume Using Management Link Error:", err);

    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }
}

