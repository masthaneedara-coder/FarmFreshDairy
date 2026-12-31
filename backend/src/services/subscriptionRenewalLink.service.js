import crypto from "crypto";
import { supabaseAdmin } from "../config/supabase.js";

const FRONTEND_URL =
  process.env.FRONTEND_URL ||
  "https://farm-fresh-dairy.vercel.app";

const TOKEN_EXPIRY_DAYS = 7;

const LEGACY_BLANK_SIZE_ITEM_ID =
  "1d3285b3-87b5-4e89-ba26-73a75000eaa5";

export async function calculateRenewalPricing(
  subscription,
  durationMonths = 1
) {
    const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });

  const renewalStartDate =
    subscription.end_date && subscription.end_date >= today
      ? new Date(
          new Date(`${subscription.end_date}T00:00:00Z`).getTime() +
            86400000
        ).toISOString().slice(0, 10)
      : today;

  const effectiveDate =
    renewalStartDate > "2027-01-01"
      ? renewalStartDate
      : "2027-01-01";
  const allowedDurations = [1, 3, 6, 9, 12];
  const months = Number(durationMonths);

  if (!allowedDurations.includes(months)) {
    throw new Error("Invalid subscription duration.");
  }

  const items = subscription?.subscription_items || [];

  if (!items.length) {
    throw new Error("No subscription items found.");
  }

  const productIds = [
    ...new Set(items.map((item) => item.product_id).filter(Boolean)),
  ];

  const { data: sizes, error: sizesError } =
    await supabaseAdmin
      .from("product_sizes")
      .select("id, product_id, label")
      .in("product_id", productIds)
      .eq("is_active", true);

  if (sizesError) throw sizesError;

  const sizeIds = (sizes || []).map((size) => size.id);

  if (!sizeIds.length) {
    throw new Error("No active product pack sizes found.");
  }

  const { data: history, error: historyError } =
    await supabaseAdmin
      .from("product_size_price_history")
      .select("product_id, product_size_id, price, effective_from")
      .in("product_id", productIds)
      .in("product_size_id", sizeIds)
      .lte("effective_from", effectiveDate)
      .order("effective_from", { ascending: false });

  if (historyError) throw historyError;

  const normalizeSize = (value) =>
    String(value || "").toLowerCase().replace(/\s+/g, "");

  let monthlyAmount = 0;

  const pricedItems = items.map((item) => {
    const targetSize =
      item.id === LEGACY_BLANK_SIZE_ITEM_ID
        ? "500ml"
        : normalizeSize(item.size);

    if (!targetSize) {
      throw new Error(
        `Missing pack size for subscription item ${item.id}.`
      );
    }

    const matchedSize = (sizes || []).find(
      (size) =>
        size.product_id === item.product_id &&
        normalizeSize(size.label) === targetSize
    );

    if (!matchedSize) {
      throw new Error(
        `Pack size ${targetSize} not found for product ${item.product_id}.`
      );
    }

    const priceRecord = (history || []).find(
      (record) =>
        record.product_id === item.product_id &&
        record.product_size_id === matchedSize.id
    );

    if (!priceRecord) {
      throw new Error(
        `No effective price found for pack ${matchedSize.label}.`
      );
    }

    const quantity = Number(item.quantity);

    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error("Invalid subscription item quantity.");
    }

    const dailyAmount = Number(priceRecord.price) * quantity;
    const itemMonthlyAmount = dailyAmount * 30;

    monthlyAmount += itemMonthlyAmount;

    return {
      itemId: item.id,
      productId: item.product_id,
      size: matchedSize.label,
      quantity,
      unitPrice: Number(priceRecord.price),
      dailyAmount,
      monthlyAmount: itemMonthlyAmount,
    };
  });

  monthlyAmount = Number(monthlyAmount.toFixed(2));

  return {
    monthlyAmount,
    durationMonths: months,
    renewalAmount: Number(
      (monthlyAmount * months).toFixed(2)
    ),
    items: pricedItems,
  };
}


function hashToken(token) {
  return crypto
    .createHash("sha256")
    .update(token)
    .digest("hex");
}

/* ==========================================================
   CREATE RENEWAL LINK
========================================================== */


export async function createSubscriptionRenewalLinkService(
  subscriptionId,
  durationMonths = 1
) {
  const allowedDurations = [1, 3, 6, 9, 12];

  const months = Number(durationMonths);

  if (!allowedDurations.includes(months)) {
    throw new Error("Invalid subscription duration.");
  }

  const { data: subscription, error: subscriptionError } =
    await supabaseAdmin
      .from("subscriptions")
     .select(`
  *,
  subscription_items(
    id,
    product_id,
    quantity,
    size,
    products(id, name)
  )
`)
      .eq("id", subscriptionId)
      .single();

  if (subscriptionError) throw subscriptionError;

  if (!subscription) {
    throw new Error("Subscription not found.");
  }

  const status = String(subscription.status || "")
    .trim()
    .toLowerCase();

  if (status !== "active") {
    throw new Error(
      "Only active subscriptions can generate renewal links."
    );
  }

  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);

  const expiresAt = new Date();
  expiresAt.setDate(
    expiresAt.getDate() + TOKEN_EXPIRY_DAYS
  );

  const { data: result, error: rpcError } =
    await supabaseAdmin.rpc(
      "create_subscription_renewal_link_record",
      {
        p_subscription_id: subscriptionId,
        p_token_hash: tokenHash,
        p_expires_at: expiresAt.toISOString(),
        p_duration_months: months,
      }
    );

  if (rpcError) {
    if (
      rpcError.message?.includes(
        "An active renewal link already exists"
      )
    ) {
      throw new Error(
        "An active renewal link already exists. Use the existing link or explicitly revoke it before generating another."
      );
    }

    // if (
    //   rpcError.message?.includes(
    //     "An expired renewal link must be explicitly revoked"
    //   )
    // ) {
    //   throw new Error(
    //     "The previous renewal link has expired. Revoke it explicitly before generating a replacement."
    //   );
    // }

    console.error("Renewal link creation failed:", {
  message: rpcError.message,
  code: rpcError.code,
  details: rpcError.details,
  hint: rpcError.hint,
});

throw new Error(
  rpcError.message || "Unable to create the renewal link."
);
  }

  if (!result?.success || !result.id) {
    throw new Error(
      "Renewal link creation was not confirmed."
    );
  }

  const renewalUrl = `${FRONTEND_URL}/renew/${token}`;

  return {
    id: result.id,
    subscriptionId,
    durationMonths: months,
    renewalUrl,
    expiresAt: result.expires_at,
  };
}


/* ==========================================================
   GET RENEWAL LINK DETAILS
========================================================== */


export async function getSubscriptionRenewalLinkService(
  token,
  { allowUsed = false } = {}
) {
  if (!token || typeof token !== "string") {
    throw new Error("Renewal token is required.");
  }

  const tokenHash = hashToken(token);

  const { data: link, error: linkError } =
    await supabaseAdmin
      .from("subscription_renewal_links")
      .select(`
        id,
        subscription_id,
        duration_months,
        expires_at,
        used_at
      `)
      .eq("token_hash", tokenHash)
      .is("used_at", null)
      .maybeSingle();

  if (linkError) throw linkError;

  if (!link) {
    throw new Error("This renewal link is invalid.");
  }

  if (link.used_at && !allowUsed) {
    throw new Error("This renewal link has already been used.");
  }
  if (link.revoked_at) {
  throw new Error("This renewal link has been revoked.");
}

  if (
    !allowUsed &&
    new Date(link.expires_at).getTime() <= Date.now()
  ) {
    throw new Error("This renewal link has expired.");
  }

  const { data: subscription, error: subscriptionError } =
    await supabaseAdmin
      .from("subscriptions")
      .select(`
        id,
        customer_id,
        start_date,
        end_date,
        status,
        is_paused,
        delivery_time,
        frequency,
        total_amount,
        payment_method,
        payment_status,
        customers(id, full_name, phone, email),
        addresses(
          id, house_no, street, area, city, state, pincode
        ),
       subscription_items(
          id,
          product_id,
          quantity,
          size,
          products(id, name, image)
        )
      `)
      .eq("id", link.subscription_id)
      .single();

  if (subscriptionError) throw subscriptionError;

  if (!subscription) {
    throw new Error("Subscription not found.");
  }

  return {
    linkId: link.id,
    subscription,
     durationMonths: Number(link.duration_months),
    expiresAt: link.expires_at,
    usedAt: link.used_at,
  };
}


/* ==========================================================
   MARK TOKEN USED
========================================================== */

export async function markSubscriptionRenewalLinkUsedService(
  token
) {
  const tokenHash = hashToken(token);

  const {
    data,
    error,
  } = await supabaseAdmin
    .from("subscription_renewal_links")
    .update({
      used_at: new Date().toISOString(),
    })
    .eq("token_hash", tokenHash)
    .is("used_at", null)
    .select()
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}