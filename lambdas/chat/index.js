const {
  TABLES,
  dbGet,
  dbQuery,
  dbUpdate,
  dbTransactWrite,
  successResponse,
  errorResponse,
  generateUUID,
  createChatId,
  chunkArray,
  asyncHandler
} = require('/opt/nodejs/utils');

// ==================== GET INBOX ====================
const getInbox = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId;
  const queryParams = event.queryStringParameters || {};
  const limit = Math.min(parseInt(queryParams.limit) || 20, 50);
  
  // Query inbox using GSI for sorted results
  const result = await dbQuery(
    TABLES.CHATS,
    'GSI1PK = :inbox',
    { ':inbox': `USER#${userId}#INBOX` },
    {
      IndexName: 'InboxIndex',
      Limit: limit,
      ScanIndexForward: false // Most recent first
    }
  );
  
  // Fetch other user profiles
  const conversations = await Promise.all(
    result.items.map(async (item) => {
      const otherProfile = await dbGet(TABLES.USERS, {
        PK: `USER#${item.otherUserId}`,
        SK: 'PROFILE'
      });
      
      return {
        chatId: item.chatId,
        otherUserId: item.otherUserId,
        firstName: otherProfile?.firstName,
        lastName: otherProfile?.lastName,
        photoUrl: otherProfile?.photoUrl,
        lastMessage: item.lastMessage,
        lastMessageTime: item.lastMessageTime,
        unreadCount: item.unreadCount || 0
      };
    })
  );
  
  return successResponse({
    conversations
  }, 'Inbox retrieved successfully');
});

// ==================== GET CHAT HISTORY ====================
const getChatHistory = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId;
  const { chatId } = event.pathParameters;
  const queryParams = event.queryStringParameters || {};
  
  const limit = Math.min(parseInt(queryParams.limit) || 50, 100);
  const cursor = queryParams.cursor;
  
  // Verify user is part of this chat
  const [user1, user2] = chatId.split('_');
  if (userId !== user1 && userId !== user2) {
    return errorResponse(403, 'FORBIDDEN', 'You are not part of this chat');
  }
  
  // Build query params
  const queryConfig = {
    Limit: limit,
    ScanIndexForward: false // Most recent first
  };
  
  // Add cursor for pagination
  if (cursor) {
    try {
      queryConfig.ExclusiveStartKey = JSON.parse(
        Buffer.from(cursor, 'base64').toString()
      );
    } catch (error) {
      return errorResponse(400, 'INVALID_CURSOR', 'Invalid pagination cursor');
    }
  }
  
  // Query messages
  const result = await dbQuery(
    TABLES.CHATS,
    'PK = :chat AND begins_with(SK, :prefix)',
    {
      ':chat': `CHAT#${chatId}`,
      ':prefix': 'MSG#'
    },
    queryConfig
  );
  
  // Clean up messages
  const messages = result.items.map(msg => ({
    messageId: msg.messageId,
    senderId: msg.senderId,
    receiverId: msg.receiverId,
    message: msg.message,
    isRead: msg.isRead || false,
    createdAt: msg.createdAt,
    timestamp: msg.SK.split('#')[1] // Extract timestamp from SK
  }));
  
  // Create next cursor
  const nextCursor = result.lastKey
    ? Buffer.from(JSON.stringify(result.lastKey)).toString('base64')
    : null;
  
  return successResponse({
    messages,
    nextCursor,
    hasMore: !!result.lastKey
  }, 'Chat history retrieved successfully');
});

// ==================== MARK MESSAGES AS READ ====================
const markAsRead = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId;
  const { chatId } = event.pathParameters;
  const body = JSON.parse(event.body);
  
  const { messageIds } = body;
  
  if (!messageIds || !Array.isArray(messageIds) || messageIds.length === 0) {
    return errorResponse(400, 'INVALID_INPUT', 'messageIds array is required');
  }
  
  // Verify user is part of this chat
  const [user1, user2] = chatId.split('_');
  if (userId !== user1 && userId !== user2) {
    return errorResponse(403, 'FORBIDDEN', 'You are not part of this chat');
  }
  
  const otherUserId = userId === user1 ? user2 : user1;
  
  // Batch update messages (max 25 at a time due to DynamoDB limits)
  const chunks = chunkArray(messageIds, 25);
  
  try {
    await Promise.all([
      // Update message read status
      ...chunks.map(chunk =>
        Promise.all(
          chunk.map(msgSK =>
            dbUpdate(
              TABLES.CHATS,
              {
                PK: `CHAT#${chatId}`,
                SK: msgSK
              },
              'SET isRead = :true',
              { ':true': true }
            ).catch(err => {
              console.warn(`Failed to update message ${msgSK}:`, err.message);
              // Continue even if individual message update fails
            })
          )
        )
      ),
      
      // Reset unread counter for this user's inbox
      dbUpdate(
        TABLES.CHATS,
        {
          PK: `USER#${userId}`,
          SK: `INBOX#${otherUserId}`
        },
        'SET unreadCount = :zero',
        { ':zero': 0 }
      ).catch(err => {
        console.warn('Failed to reset unread count:', err.message);
      })
    ]);
    
    return successResponse(null, 'Messages marked as read');
    
  } catch (error) {
    console.error('Error marking messages as read:', error);
    throw error;
  }
});

// ==================== MAIN HANDLER ====================
exports.handler = async (event) => {
  console.log('Chat Event:', JSON.stringify(event, null, 2));
  
  const path = event.path || event.requestContext?.resourcePath;
  const method = event.httpMethod;
  
  try {
    if (path.includes('/chat/inbox') && method === 'GET') {
      return await getInbox(event);
    }
    
    if (path.includes('/chat/history') && method === 'GET') {
      return await getChatHistory(event);
    }
    
    if (path.includes('/chat/read') && method === 'POST') {
      return await markAsRead(event);
    }
    
    return errorResponse(404, 'NOT_FOUND', 'Endpoint not found');
    
  } catch (error) {
    console.error('Unhandled error:', error);
    return errorResponse(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  }
};