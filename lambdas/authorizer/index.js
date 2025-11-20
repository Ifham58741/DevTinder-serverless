const { verifyToken } = require('/opt/nodejs/utils');

exports.handler = async (event) => {
  console.log('Authorizer Event:', JSON.stringify(event, null, 2));

  try {
    // Extract token from Authorization header
    const token = event.authorizationToken?.replace('Bearer ', '');
    
    if (!token) {
      throw new Error('No token provided');
    }

    // Verify JWT
    const decoded = verifyToken(token);
    
   
    
    const methodArn = event.methodArn;
    const arnPartials = methodArn.split(':');
    const apiGatewayArnPartials = arnPartials[5].split('/');
    const awsAccountId = arnPartials[4];
    const region = arnPartials[3];
    const apiId = apiGatewayArnPartials[0];
    const stage = apiGatewayArnPartials[1];
    
    // Allow all methods and all paths for this stage
    const resource = `arn:aws:execute-api:${region}:${awsAccountId}:${apiId}/${stage}/*/*`;
    // ======================================================

    // Generate policy with the wildcard resource
    const policy = generatePolicy(decoded.userId, 'Allow', resource);
    
    // Add user context for downstream lambdas
    policy.context = {
      userId: decoded.userId,
      email: decoded.email
    };
    
    console.log('Authorization successful for user:', decoded.userId);
    return policy;
    
  } catch (error) {
    console.error('Authorization failed:', error.message);
    throw new Error('Unauthorized');
  }
};

const generatePolicy = (principalId, effect, resource) => {
  const authResponse = {
    principalId
  };

  if (effect && resource) {
    authResponse.policyDocument = {
      Version: '2012-10-17',
      Statement: [
        {
          Action: 'execute-api:Invoke',
          Effect: effect,
          Resource: resource 
        }
      ]
    };
  }

  return authResponse;
};