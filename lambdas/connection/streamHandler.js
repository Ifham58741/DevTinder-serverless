// DynamoDB Stream handler for sending notifications when connections are made
// This is an example of event-driven architecture
// In production, you would integrate with Amazon SES or SNS here

exports.handler = async (event) => {
  console.log('Stream Event:', JSON.stringify(event, null, 2));
  
  try {
    for (const record of event.Records) {
      // Process only INSERT and MODIFY events
      if (record.eventName === 'INSERT' || record.eventName === 'MODIFY') {
        const newImage = record.dynamodb.NewImage;
        const oldImage = record.dynamodb.OldImage;
        
        // Convert DynamoDB format to regular object
        const newItem = unmarshall(newImage);
        const oldItem = oldImage ? unmarshall(oldImage) : null;
        
        // Check if status changed to 'interested' (new connection request)
        if (newItem.status === 'interested' && (!oldItem || oldItem.status !== 'interested')) {
          console.log(`New connection request: ${newItem.fromUserId} → ${newItem.toUserId}`);
          
          // TODO: Send email notification via Amazon SES
          // await sendEmailNotification({
          //   to: toUserEmail,
          //   subject: 'You have a new connection request on DevTinder!',
          //   body: `${fromUserName} is interested in connecting with you.`
          // });
          
          // For now, just log
          console.log(`[NOTIFICATION] Would send email to user ${newItem.toUserId}`);
        }
        
        // Check if status changed to 'accepted' (connection formed)
        if (newItem.status === 'accepted' && oldItem && oldItem.status === 'interested') {
          console.log(`Connection accepted: ${newItem.fromUserId} ↔ ${newItem.toUserId}`);
          
          // TODO: Send email notification to both users
          console.log(`[NOTIFICATION] Would send connection confirmation emails to both users`);
        }
      }
    }
    
    return {
      statusCode: 200,
      body: JSON.stringify({ message: 'Stream processed successfully' })
    };
    
  } catch (error) {
    console.error('Stream processing error:', error);
    // Don't throw error to avoid infinite retries
    return {
      statusCode: 500,
      body: JSON.stringify({ error: error.message })
    };
  }
};

// Helper to convert DynamoDB format to regular JS object
function unmarshall(dynamoDbItem) {
  const obj = {};
  
  for (const key in dynamoDbItem) {
    const value = dynamoDbItem[key];
    
    if (value.S !== undefined) obj[key] = value.S;
    else if (value.N !== undefined) obj[key] = Number(value.N);
    else if (value.BOOL !== undefined) obj[key] = value.BOOL;
    else if (value.NULL !== undefined) obj[key] = null;
    else if (value.M !== undefined) obj[key] = unmarshall(value.M);
    else if (value.L !== undefined) obj[key] = value.L.map(item => unmarshall({ item }).item);
    else if (value.SS !== undefined) obj[key] = value.SS;
    else if (value.NS !== undefined) obj[key] = value.NS.map(Number);
  }
  
  return obj;
}