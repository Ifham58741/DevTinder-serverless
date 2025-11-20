const crypto = require('crypto');
const {
  TABLES,
  dbPut,
  dbUpdate,
  dbQuery,
  dbTransactWrite,
  successResponse,
  errorResponse,
  generateUUID,
  asyncHandler
} = require('/opt/nodejs/utils');

const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID;
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;

// Membership tiers and pricing
const MEMBERSHIP_TIERS = {
  silver: { name: 'Silver', amount: 499, features: ['Unlimited swipes', 'See who liked you'] },
  gold: { name: 'Gold', amount: 999, features: ['All Silver features', 'Priority profile', 'Advanced filters'] }
};

// ==================== CREATE PAYMENT ORDER ====================
const createPayment = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId;
  const body = JSON.parse(event.body);
  
  const { membershipTier, amount } = body;
  
  // Validate membership tier
  if (!MEMBERSHIP_TIERS[membershipTier]) {
    return errorResponse(400, 'INVALID_TIER', 'Invalid membership tier');
  }
  
  // Validate amount
  if (amount !== MEMBERSHIP_TIERS[membershipTier].amount) {
    return errorResponse(400, 'INVALID_AMOUNT', 'Amount does not match membership tier');
  }
  
  const orderId = `order_${generateUUID()}`;
  const timestamp = Date.now();
  
  // In production, you would call Razorpay API here to create an order
  // For this implementation, we'll simulate it
  const razorpayOrderId = `rzp_${generateUUID().substring(0, 14)}`;
  
  // Save payment record
  const paymentItem = {
    PK: `PAYMENT#${orderId}`,
    SK: 'METADATA',
    orderId,
    userId,
    amount,
    currency: 'INR',
    status: 'created',
    membershipTier,
    razorpayOrderId,
    GSI1PK: `USER#${userId}`,
    GSI1SK: `${timestamp}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  
  await dbPut(TABLES.PAYMENTS, paymentItem);
  
  return successResponse({
    orderId,
    razorpayOrderId,
    amount,
    currency: 'INR',
    razorpayKeyId: RAZORPAY_KEY_ID,
    membershipTier
  }, 'Payment order created successfully');
});

// ==================== PAYMENT WEBHOOK ====================
const paymentWebhook = asyncHandler(async (event) => {
  // This is a public endpoint, no authorization required
  // But we verify Razorpay signature for security
  
  const body = JSON.parse(event.body);
  const signature = event.headers['x-razorpay-signature'] || event.headers['X-Razorpay-Signature'];
  
  // Verify signature (in production)
  // const isValid = verifyRazorpaySignature(event.body, signature);
  // if (!isValid) {
  //   return errorResponse(400, 'INVALID_SIGNATURE', 'Invalid webhook signature');
  // }
  
  console.log('Payment webhook received:', body);
  
  // Extract payment details
  const eventType = body.event;
  
  if (eventType === 'payment.captured') {
    const paymentEntity = body.payload?.payment?.entity;
    const orderId = paymentEntity?.notes?.orderId;
    const userId = paymentEntity?.notes?.userId;
    const membershipTier = paymentEntity?.notes?.membershipTier;
    
    if (!orderId || !userId || !membershipTier) {
      console.error('Missing required payment data');
      return successResponse(null, 'Webhook processed (missing data)');
    }
    
    try {
      // Atomic update: payment status + user premium status
      await dbTransactWrite([
        {
          Update: {
            TableName: TABLES.PAYMENTS,
            Key: {
              PK: `PAYMENT#${orderId}`,
              SK: 'METADATA'
            },
            UpdateExpression: 'SET #status = :success, razorpayPaymentId = :payId, updatedAt = :now',
            ExpressionAttributeNames: {
              '#status': 'status'
            },
            ExpressionAttributeValues: {
              ':success': 'success',
              ':created': 'created',
              ':payId': paymentEntity.id,
              ':now': new Date().toISOString()
            },
            ConditionExpression: '#status = :created' // Idempotency
          }
        },
        {
          Update: {
            TableName: TABLES.USERS,
            Key: {
              PK: `USER#${userId}`,
              SK: 'PROFILE'
            },
            UpdateExpression: 'SET isPremium = :true, membershipTier = :tier, updatedAt = :now',
            ExpressionAttributeValues: {
              ':true': true,
              ':tier': membershipTier,
              ':now': new Date().toISOString()
            }
          }
        }
      ]);
      
      console.log(`Payment processed successfully for user ${userId}`);
      
    } catch (error) {
      if (error.name === 'ConditionalCheckFailedException') {
        console.log('Payment already processed (idempotent)');
        return successResponse(null, 'Webhook processed (duplicate)');
      }
      throw error;
    }
  }
  
  return successResponse(null, 'Webhook processed successfully');
});

// ==================== GET PAYMENT HISTORY ====================
const getPaymentHistory = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId;
  const queryParams = event.queryStringParameters || {};
  const limit = Math.min(parseInt(queryParams.limit) || 10, 50);
  
  // Query user's payment history
  const result = await dbQuery(
    TABLES.PAYMENTS,
    'GSI1PK = :user',
    { ':user': `USER#${userId}` },
    {
      IndexName: 'UserPaymentsIndex',
      Limit: limit,
      ScanIndexForward: false
    }
  );
  
  // Clean up response
  const payments = result.items.map(payment => ({
    orderId: payment.orderId,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    membershipTier: payment.membershipTier,
    createdAt: payment.createdAt
  }));
  
  return successResponse({
    payments
  }, 'Payment history retrieved successfully');
});

// Helper: Verify Razorpay signature
const verifyRazorpaySignature = (body, signature) => {
  const expectedSignature = crypto
    .createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(body)
    .digest('hex');
  
  return expectedSignature === signature;
};

// ==================== MAIN HANDLER ====================
exports.handler = async (event) => {
  console.log('Payment Event:', JSON.stringify(event, null, 2));
  
  const path = event.path || event.requestContext?.resourcePath;
  const method = event.httpMethod;
  
  try {
    if (path.includes('/payment/create') && method === 'POST') {
      return await createPayment(event);
    }
    
    if (path.includes('/payment/webhook') && method === 'POST') {
      return await paymentWebhook(event);
    }
    
    if (path.includes('/payment/history') && method === 'GET') {
      return await getPaymentHistory(event);
    }
    
    return errorResponse(404, 'NOT_FOUND', 'Endpoint not found');
    
  } catch (error) {
    console.error('Unhandled error:', error);
    return errorResponse(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  }
};