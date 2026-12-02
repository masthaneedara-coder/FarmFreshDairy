
export default async function handler(req, res) {
  // 1. Verify cron authorization
  const cronSecret = process.env.CRON_SECRET;

  if (
    !cronSecret ||
    req.headers.authorization !== `Bearer ${cronSecret}`
  ) {
    console.warn("Unauthorized delivery cron request");

    return res.status(401).json({
      success: false,
      message: "Unauthorized",
    });
  }

  // 2. Accept only GET requests
  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed",
    });
  }

  try {
    console.log("==================================");
    console.log("VERCEL DELIVERY GENERATION");
    console.log("Time:", new Date().toISOString());
    console.log("==================================");

    // 3. Generate today's deliveries
    const {
      generateTodayDeliveriesService,
    } = await import(
      "../../src/services/subscriptionDelivery.service.js"
    );

    const deliveryResult =
      await generateTodayDeliveriesService();

    console.log("Generated:", deliveryResult.created?.length || 0);
    console.log("Existing:", deliveryResult.updated?.length || 0);
    console.log("Skipped:", deliveryResult.skipped || 0);

    // 4. Automatically assign delivery boys
    const {
      autoAssignTodayDeliveriesService,
    } = await import(
      "../../src/services/deliveryAssignment.service.js"
    );

    const assignmentResult =
      await autoAssignTodayDeliveriesService();

    console.log("Auto assigned:", assignmentResult.assigned);
    console.log("Auto assignment pending:", assignmentResult.pending);

    // 5. Return result
    return res.status(200).json({
      success: true,
      message: "Delivery generation and auto assignment completed",

      generated: deliveryResult.created?.length || 0,
      existing: deliveryResult.updated?.length || 0,
      skipped: deliveryResult.skipped || 0,

      autoAssignment: {
        enabled: assignmentResult.enabled,
        assigned: assignmentResult.assigned,
        pending: assignmentResult.pending,
        workload: assignmentResult.workload,
      },
    });

  } catch (error) {
    console.error("DELIVERY CRON ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Delivery generation failed",
      error: error.message,
    });
  }
}
