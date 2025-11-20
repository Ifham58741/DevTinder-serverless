const { ApiGatewayManagementApiClient, PostToConnectionCommand } = require('@aws-sdk/client-apigatewaymanagementapi');
const {
  TABLES,
  dbGet,
  dbQuery,
  dbUpdate,
  dbDelete,
  dbTransactWrite,
  generateUUID,
  createChatId,
  response
} = require('/opt/nodejs/utils');

const WEBSOCKET_ENDPOINT = process.env.WEBSOCKET_ENDPOINT;

// Initialize API Gateway Management API client
const apigwManagementApi = new ApiGatewayManagementApiClient({
  endpoint: WEBSOCKET_ENDPOINT
});

exports.handler = async (event) => {
  console.log('WebSocket Message Event:', JSON.stringify(event, null, 2));
  
  const connectionId = event.requestContext.connectionId;
  const body = JSON.parse(event.body);
  
  try {
    // Find sender by connectionId
    const senderResult = await dbQuery(
      TABLES.WS_CONNECTIONS,
      'GSI1PK = :conn',
      { ':conn': `CONN#${connectionId}` },
      {
        IndexName: 'ConnectionIdIndex',
        Limit: 1
      }
    );
    
    if (senderResult.items.length === 0) {
      console.error('Connection not found');
      return response(401, { error: 'Unauthorized' });
    }
    
    const senderId = senderResult.items[0].PK.replace('USER#', '');
    const { action, data } = body;
    
    console.log(`Action: ${action}, SenderId: ${senderId}`);
    
    switch (action) {
      case 'sendMessage':
        return await handleSendMessage(senderId, data, connectionId);
      
      case 'ping':
        return await handlePing(senderId, connectionId);
      
      default:
        console.log(`Unknown action: ${action}`);
        return response(400, { error: 'Unknown action' });
    }
    
  } catch (error) {
    console.error('Message handler error:', error);
    return response(500, { error: 'Internal server error' });
  }
};

// ==================== HANDLE SEND MESSAGE ====================
const handleSendMessage = async (senderId, data, senderConnectionId) => {
  const { receiverId, message } = data;
  
  if (!receiverId || !message) {
    return response(400, { error: 'receiverId and message are required' });
  }
  
  // Verify they are connected (friends)
  const areConnected = await verifyConnection(senderId, receiverId);
  
  if (!areConnected) {
    return response(403, { error: 'Not connected with this user' });
  }
  
  const timestamp = Date.now();
  const messageId = generateUUID();
  const chatId = createChatId(senderId, receiverId);
  
  // Save message to database with atomic inbox updates
  try {
    await dbTransactWrite([
      {
        Put: {
          TableName: TABLES.CHATS,
          Item: {
            PK: `CHAT#${chatId}`,
            SK: `MSG#${timestamp}#${messageId}`,
            messageId,
            chatId,
            senderId,
            receiverId,
            message,
            isRead: false,
            createdAt: new Date().toISOString()
          }
        }
      },
      {
        Put: {
          TableName: TABLES.CHATS,
          Item: {
            PK: `USER#${senderId}`,
            SK: `INBOX#${receiverId}`,
            chatId,
            otherUserId: receiverId,
            lastMessage: message.substring(0, 100),
            lastMessageTime: timestamp,
            unreadCount: 0,
            GSI1PK: `USER#${senderId}#INBOX`,
            GSI1SK: `${timestamp}`,
            updatedAt: new Date().toISOString()
          }
        }
      },
      {
        Update: {
          TableName: TABLES.CHATS,
          Key: {
            PK: `USER#${receiverId}`,
            SK: `INBOX#${senderId}`
          },
          UpdateExpression: 'SET chatId = :chatId, otherUserId = :other, lastMessage = :msg, lastMessageTime = :time, GSI1PK = :gsi1pk, GSI1SK = :gsi1sk, updatedAt = :now ADD unreadCount :inc',
          ExpressionAttributeValues: {
            ':chatId': chatId,
            ':other': senderId,
            ':msg': message.substring(0, 100),
            ':time': timestamp,
            ':gsi1pk': `USER#${receiverId}#INBOX`,
            ':gsi1sk': `${timestamp}`,
            ':now': new Date().toISOString(),
            ':inc': 1
          }
        }
      }
    ]);
    
    console.log(`Message saved: ${messageId}`);
    
  } catch (error) {
    console.error('Error saving message:', error);
    return response(500, { error: 'Failed to save message' });
  }
  
  // Send confirmation to sender
  await postToConnection(senderConnectionId, {
    type: 'messageSent',
    data: {
      messageId,
      timestamp
    }
  });
  
  // Send message to receiver if online
  const receiverConnections = await getUserConnections(receiverId);
  
  if (receiverConnections.length > 0) {
    const payload = {
      type: 'newMessage',
      data: {
        messageId,
        senderId,
        message,
        timestamp
      }
    };
    
    // Send to all receiver's connections
    await Promise.all(
      receiverConnections.map(connId => postToConnection(connId, payload))
    );
  }
  
  return response(200, { message: 'Message sent' });
};

// ==================== HANDLE PING ====================
const handlePing = async (userId, connectionId) => {
  // Update last ping time and refresh TTL
  await dbUpdate(
    TABLES.WS_CONNECTIONS,
    {
      PK: `USER#${userId}`,
      SK: `WS#${connectionId}`
    },
    'SET lastPingAt = :now, #ttl = :newTtl',
    {
      ':now': new Date().toISOString(),
      ':newTtl': Math.floor(Date.now() / 1000) + (2 * 60 * 60)
    },
    { '#ttl': 'ttl' }
  );
  
  // Send pong response
  await postToConnection(connectionId, { type: 'pong' });
  
  return response(200, { message: 'Pong' });
};

// ==================== HELPER FUNCTIONS ====================

// Verify if two users are connected (friends)
const verifyConnection = async (userId1, userId2) => {
  // Check if connection exists in either direction with accepted status
  const check1 = await dbGet(TABLES.CONNECTIONS, {
    PK: `USER#${userId1}`,
    SK: `REQUEST#${userId2}`
  });
  
  if (check1 && check1.status === 'accepted') {
    return true;
  }
  
  const check2 = await dbGet(TABLES.CONNECTIONS, {
    PK: `USER#${userId2}`,
    SK: `REQUEST#${userId1}`
  });
  
  return check2 && check2.status === 'accepted';
};

// Get all active connections for a user
const getUserConnections = async (userId) => {
  const result = await dbQuery(
    TABLES.WS_CONNECTIONS,
    'PK = :user AND begins_with(SK, :prefix)',
    {
      ':user': `USER#${userId}`,
      ':prefix': 'WS#'
    }
  );
  
  return result.items.map(item => item.connectionId);
};

// Post message to a WebSocket connection
const postToConnection = async (connectionId, data) => {
  try {
    await apigwManagementApi.send(
      new PostToConnectionCommand({
        ConnectionId: connectionId,
        Data: JSON.stringify(data)
      })
    );
    
    console.log(`Message sent to connection ${connectionId}`);
    
  } catch (error) {
    if (error.statusCode === 410) {
      // Connection is stale (410 Gone), remove it
      console.log(`Stale connection detected: ${connectionId}, removing...`);
      
      // Find and delete the stale connection
      const result = await dbQuery(
        TABLES.WS_CONNECTIONS,
        'GSI1PK = :conn',
        { ':conn': `CONN#${connectionId}` },
        {
          IndexName: 'ConnectionIdIndex',
          Limit: 1
        }
      );
      
      if (result.items.length > 0) {
        const connection = result.items[0];
        const userId = connection.PK.replace('USER#', '');
        
        await dbDelete(TABLES.WS_CONNECTIONS, {
          PK: `USER#${userId}`,
          SK: `WS#${connectionId}`
        });
        
        console.log(`Stale connection removed: ${connectionId}`);
      }
    } else {
      console.error(`Error posting to connection ${connectionId}:`, error);
      throw error;
    }
  }
};