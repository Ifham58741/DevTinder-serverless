const {
  TABLES,
  dbPut,
  verifyToken,
  response
} = require('/opt/nodejs/utils');

exports.handler = async (event) => {
  console.log('WebSocket Connect Event:', JSON.stringify(event, null, 2));
  
  const connectionId = event.requestContext.connectionId;
  const token = event.queryStringParameters?.token;
  
  try {
    // Verify JWT token
    if (!token) {
      console.error('No token provided');
      return response(401, { message: 'Unauthorized: No token provided' });
    }
    
    const decoded = verifyToken(token);
    const userId = decoded.userId;
    
    console.log(`User ${userId} connecting with connectionId ${connectionId}`);
    
    // Store connection in database
    const item = {
      PK: `USER#${userId}`,
      SK: `WS#${connectionId}`,
      connectionId,
      userId,
      connectedAt: new Date().toISOString(),
      lastPingAt: new Date().toISOString(),
      GSI1PK: `CONN#${connectionId}`,
      // TTL as backup cleanup (2 hours)
      ttl: Math.floor(Date.now() / 1000) + (2 * 60 * 60)
    };
    
    await dbPut(TABLES.WS_CONNECTIONS, item);
    
    console.log(`Connection stored successfully for user ${userId}`);
    
    return response(200, { message: 'Connected' });
    
  } catch (error) {
    console.error('Connection error:', error);
    
    if (error.message.includes('Invalid or expired token')) {
      return response(401, { message: 'Unauthorized: Invalid token' });
    }
    
    return response(500, { message: 'Internal server error' });
  }
};