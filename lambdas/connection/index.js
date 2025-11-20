const {
  TABLES,
  dbGet,
  dbPut,
  dbUpdate,
  dbQuery,
  successResponse,
  errorResponse,
  generateUUID,
  asyncHandler
} = require('/opt/nodejs/utils');

// ==================== SEND CONNECTION REQUEST ====================
const sendRequest = asyncHandler(async (event) => {
  const fromUserId = event.requestContext.authorizer.userId;
  const { status, toUserId } = event.pathParameters;
  
  // Validate status
  if (!['interested', 'ignored'].includes(status)) {
    return errorResponse(400, 'INVALID_STATUS', 'Status must be "interested" or "ignored"');
  }
  
  // Prevent self-connection
  if (fromUserId === toUserId) {
    return errorResponse(400, 'SELF_CONNECTION', 'Cannot send request to yourself');
  }
  
  // Check if target user exists
  const targetUser = await dbGet(TABLES.USERS, {
    PK: `USER#${toUserId}`,
    SK: 'PROFILE'
  });
  
  if (!targetUser) {
    return errorResponse(404, 'USER_NOT_FOUND', 'Target user not found');
  }
  
  // Check if request already exists
  const existingRequest = await dbGet(TABLES.CONNECTIONS, {
    PK: `USER#${fromUserId}`,
    SK: `REQUEST#${toUserId}`
  });
  
  if (existingRequest) {
    return errorResponse(409, 'REQUEST_EXISTS', `Request already exists with status: ${existingRequest.status}`);
  }
  
  const timestamp = Date.now();
  
  // Create connection request
  const item = {
    PK: `USER#${fromUserId}`,
    SK: `REQUEST#${toUserId}`,
    fromUserId,
    toUserId,
    status,
    timestamp,
    GSI1PK: `USER#${toUserId}`,
    GSI1SK: `RECEIVED#${fromUserId}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  
  try {
    await dbPut(TABLES.CONNECTIONS, item, 'attribute_not_exists(PK)');
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') {
      return errorResponse(409, 'REQUEST_EXISTS', 'Request already sent');
    }
    throw error;
  }
  
  // Update sender's connection stats
  await dbUpdate(
    TABLES.USERS,
    { PK: `USER#${fromUserId}`, SK: 'PROFILE' },
    'ADD connectionStats.sentCount :inc',
    { ':inc': 1 }
  );
  
  // Update receiver's connection stats (only for interested)
  if (status === 'interested') {
    await dbUpdate(
      TABLES.USERS,
      { PK: `USER#${toUserId}`, SK: 'PROFILE' },
      'ADD connectionStats.receivedCount :inc',
      { ':inc': 1 }
    );
  }
  
  return successResponse(
    { fromUserId, toUserId, status },
    'Request sent successfully'
  );
});

// ==================== GET RECEIVED REQUESTS ====================
const getRequests = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId;
  const queryParams = event.queryStringParameters || {};
  const status = queryParams.status || 'interested';
  
  // Validate status
  if (!['interested', 'accepted', 'rejected'].includes(status)) {
    return errorResponse(400, 'INVALID_STATUS', 'Invalid status filter');
  }
  
  // Query received requests
  // FIX: Moved :status to the 3rd argument and removed ExpressionAttributeValues from options
  const result = await dbQuery(
    TABLES.CONNECTIONS,
    'GSI1PK = :user AND begins_with(GSI1SK, :prefix)',
    {
      ':user': `USER#${userId}`,
      ':prefix': 'RECEIVED#',
      ':status': status // Added here
    },
    {
      IndexName: 'ReverseIndex',
      FilterExpression: '#status = :status',
      ExpressionAttributeNames: { '#status': 'status' },
      ScanIndexForward: false
    }
  );
  
  // Fetch sender profiles
  const requests = await Promise.all(
    result.items.map(async (request) => {
      const senderProfile = await dbGet(TABLES.USERS, {
        PK: `USER#${request.fromUserId}`,
        SK: 'PROFILE'
      });
      
      return {
        fromUserId: request.fromUserId,
        firstName: senderProfile?.firstName,
        lastName: senderProfile?.lastName,
        photoUrl: senderProfile?.photoUrl,
        skills: senderProfile?.skills,
        age: senderProfile?.age,
        city: senderProfile?.city,
        about: senderProfile?.about,
        timestamp: request.timestamp,
        createdAt: request.createdAt
      };
    })
  );
  
  return successResponse({
    requests,
    count: requests.length
  }, 'Requests retrieved successfully');
});

// ==================== REVIEW REQUEST ====================
const reviewRequest = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId; // I am the receiver
  const { status, requestId } = event.pathParameters; // requestId is fromUserId
  
  // Validate status
  if (!['accepted', 'rejected'].includes(status)) {
    return errorResponse(400, 'INVALID_STATUS', 'Status must be "accepted" or "rejected"');
  }
  
  const fromUserId = requestId;
  
  // Check if request exists
  const request = await dbGet(TABLES.CONNECTIONS, {
    PK: `USER#${fromUserId}`,
    SK: `REQUEST#${userId}`
  });
  
  if (!request) {
    return errorResponse(404, 'REQUEST_NOT_FOUND', 'Request not found');
  }
  
  // Check if already reviewed
  if (request.status !== 'interested') {
    return errorResponse(400, 'ALREADY_REVIEWED', `Request already ${request.status}`);
  }
  
  // Update request status
  await dbUpdate(
    TABLES.CONNECTIONS,
    { PK: `USER#${fromUserId}`, SK: `REQUEST#${userId}` },
    'SET #status = :newStatus, updatedAt = :now',
    {
      ':newStatus': status,
      ':interested': 'interested',
      ':now': new Date().toISOString()
    },
    { '#status': 'status' },
    '#status = :interested'
  );
  
  // If accepted, update friend counts for both users
  if (status === 'accepted') {
    await Promise.all([
      dbUpdate(
        TABLES.USERS,
        { PK: `USER#${fromUserId}`, SK: 'PROFILE' },
        'ADD connectionStats.friendsCount :inc',
        { ':inc': 1 }
      ),
      dbUpdate(
        TABLES.USERS,
        { PK: `USER#${userId}`, SK: 'PROFILE' },
        'ADD connectionStats.friendsCount :inc',
        { ':inc': 1 }
      )
    ]);
  }
  
  return successResponse(
    { fromUserId, toUserId: userId, status },
    `Request ${status} successfully`
  );
});

// ==================== GET CONNECTIONS (FRIENDS) ====================
const getConnections = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId;
  
  // Get connections where I sent request AND status = accepted
  // FIX: Moved :accepted to 3rd argument
  const sentPromise = dbQuery(
    TABLES.CONNECTIONS,
    'PK = :user AND begins_with(SK, :prefix)',
    {
      ':user': `USER#${userId}`,
      ':prefix': 'REQUEST#',
      ':accepted': 'accepted' // Added here
    },
    {
      FilterExpression: '#status = :accepted',
      ExpressionAttributeNames: { '#status': 'status' }
    }
  );
  
  // Get connections where I received request AND status = accepted
  // FIX: Moved :accepted to 3rd argument
  const receivedPromise = dbQuery(
    TABLES.CONNECTIONS,
    'GSI1PK = :user AND begins_with(GSI1SK, :prefix)',
    {
      ':user': `USER#${userId}`,
      ':prefix': 'RECEIVED#',
      ':accepted': 'accepted' // Added here
    },
    {
      IndexName: 'ReverseIndex',
      FilterExpression: '#status = :accepted',
      ExpressionAttributeNames: { '#status': 'status' }
    }
  );
  
  const [sent, received] = await Promise.all([sentPromise, receivedPromise]);
  
  // Extract friend IDs
  const friendIds = [
    ...sent.items.map(item => ({ userId: item.toUserId, since: item.updatedAt })),
    ...received.items.map(item => ({ userId: item.fromUserId, since: item.updatedAt }))
  ];
  
  // Fetch friend profiles
  const connections = await Promise.all(
    friendIds.map(async (friend) => {
      const profile = await dbGet(TABLES.USERS, {
        PK: `USER#${friend.userId}`,
        SK: 'PROFILE'
      });
      
      return {
        userId: friend.userId,
        firstName: profile?.firstName,
        lastName: profile?.lastName,
        photoUrl: profile?.photoUrl,
        skills: profile?.skills,
        city: profile?.city,
        since: friend.since
      };
    })
  );
  
  return successResponse({
    connections,
    count: connections.length
  }, 'Connections retrieved successfully');
});

// ==================== MAIN HANDLER ====================
exports.handler = async (event) => {
  console.log('Connection Event:', JSON.stringify(event, null, 2));
  
  const path = event.path || event.requestContext?.resourcePath;
  const method = event.httpMethod;
  
  try {
    if (path.includes('/request/send') && method === 'POST') {
      return await sendRequest(event);
    }
    
    if (path.includes('/request/review') && method === 'POST') {
      return await reviewRequest(event);
    }
    
    if (path.includes('/request') && method === 'GET') {
      return await getRequests(event);
    }
    
    if (path.includes('/user/connections') && method === 'GET') {
      return await getConnections(event);
    }
    
    return errorResponse(404, 'NOT_FOUND', 'Endpoint not found');
    
  } catch (error) {
    console.error('Unhandled error:', error);
    return errorResponse(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  }
};