const {
  TABLES,
  dbQuery,
  dbDelete,
  response
} = require('/opt/nodejs/utils');

exports.handler = async (event) => {
  console.log('WebSocket Disconnect Event:', JSON.stringify(event, null, 2));
  
  const connectionId = event.requestContext.connectionId;
  
  try {
    // Find user by connectionId
    const result = await dbQuery(
      TABLES.WS_CONNECTIONS,
      'GSI1PK = :conn',
      { ':conn': `CONN#${connectionId}` },
      {
        IndexName: 'ConnectionIdIndex',
        Limit: 1
      }
    );
    
    if (result.items.length === 0) {
      console.log(`Connection ${connectionId} not found in database`);
      return response(200, { message: 'Disconnected' });
    }
    
    const connection = result.items[0];
    const userId = connection.PK.replace('USER#', '');
    
    console.log(`Disconnecting user ${userId} with connectionId ${connectionId}`);
    
    // Delete connection from database
    await dbDelete(TABLES.WS_CONNECTIONS, {
      PK: `USER#${userId}`,
      SK: `WS#${connectionId}`
    });
    
    console.log(`Connection cleaned up successfully for user ${userId}`);
    
    return response(200, { message: 'Disconnected' });
    
  } catch (error) {
    console.error('Disconnect error:', error);
    // Don't fail on disconnect errors
    return response(200, { message: 'Disconnected' });
  }
};