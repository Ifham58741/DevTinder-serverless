const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand, DeleteCommand, QueryCommand, BatchWriteCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

// Initialize DynamoDB Client
const client = new DynamoDBClient({
  region: process.env.REGION || 'us-east-1'
});

const docClient = DynamoDBDocumentClient.from(client, {
  marshallOptions: {
    removeUndefinedValues: true,
    convertEmptyValues: false
  }
});

// Environment variables
const TABLES = {
  USERS: process.env.USERS_TABLE,
  CONNECTIONS: process.env.CONNECTIONS_TABLE,
  CHATS: process.env.CHATS_TABLE,
  PAYMENTS: process.env.PAYMENTS_TABLE,
  WS_CONNECTIONS: process.env.WS_CONNECTIONS_TABLE
};

const JWT_SECRET = process.env.JWT_SECRET;

// Response helpers
const response = (statusCode, body) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Credentials': true
  },
  body: JSON.stringify(body)
});

const successResponse = (data, message = 'Success') => 
  response(200, { success: true, data, message });

const createdResponse = (data, message = 'Created successfully') => 
  response(201, { success: true, data, message });

const errorResponse = (statusCode, code, message) => 
  response(statusCode, { success: false, error: { code, message } });

// JWT helpers
const generateToken = (userId, email) => {
  return jwt.sign({ userId, email }, JWT_SECRET, { expiresIn: '7d' });
};

const verifyToken = (token) => {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (error) {
    throw new Error('Invalid or expired token');
  }
};

// Password helpers
const hashPassword = async (password) => {
  return await bcrypt.hash(password, 10);
};

const comparePassword = async (password, hash) => {
  return await bcrypt.compare(password, hash);
};

// UUID generator
const generateUUID = () => uuidv4();

// Validation helpers
const validateEmail = (email) => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
};

const validatePassword = (password) => {
  // At least 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 special char
  const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;
  return passwordRegex.test(password);
};

const validateRequiredFields = (data, fields) => {
  const missing = fields.filter(field => !data[field]);
  if (missing.length > 0) {
    throw new Error(`Missing required fields: ${missing.join(', ')}`);
  }
};

// Deterministic hash for sharding
const deterministicHash = (str) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
};

// Shuffle array
const shuffleArray = (array) => {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
};

// Chunk array for batch operations
const chunkArray = (array, size) => {
  const chunks = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
};

// Create sorted chat ID
const createChatId = (userId1, userId2) => {
  return [userId1, userId2].sort().join('_');
};

// Parse authorization header
const parseAuthHeader = (authHeader) => {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Missing or invalid authorization header');
  }
  return authHeader.substring(7);
};

// Error handler wrapper
const asyncHandler = (fn) => {
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (error) {
      console.error('Error:', error);
      
      // Handle specific error types
      if (error.message.includes('Invalid or expired token')) {
        return errorResponse(401, 'UNAUTHORIZED', error.message);
      }
      
      if (error.message.includes('Missing required fields')) {
        return errorResponse(400, 'INVALID_INPUT', error.message);
      }
      
      if (error.name === 'ConditionalCheckFailedException') {
        return errorResponse(409, 'CONFLICT', 'Resource already exists or condition not met');
      }
      
      if (error.message.includes('not found')) {
        return errorResponse(404, 'NOT_FOUND', error.message);
      }
      
      return errorResponse(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
    }
  };
};

// DynamoDB helpers
const dbGet = async (tableName, key) => {
  const result = await docClient.send(new GetCommand({
    TableName: tableName,
    Key: key
  }));
  return result.Item;
};

const dbPut = async (tableName, item, conditionExpression = null) => {
  const params = {
    TableName: tableName,
    Item: item
  };
  
  if (conditionExpression) {
    params.ConditionExpression = conditionExpression;
  }
  
  await docClient.send(new PutCommand(params));
};

const dbUpdate = async (tableName, key, updateExpression, expressionAttributeValues, expressionAttributeNames = null, conditionExpression = null) => {
  const params = {
    TableName: tableName,
    Key: key,
    UpdateExpression: updateExpression,
    ExpressionAttributeValues: expressionAttributeValues,
    ReturnValues: 'ALL_NEW'
  };
  
  if (expressionAttributeNames) {
    params.ExpressionAttributeNames = expressionAttributeNames;
  }
  
  if (conditionExpression) {
    params.ConditionExpression = conditionExpression;
  }
  
  const result = await docClient.send(new UpdateCommand(params));
  return result.Attributes;
};

const dbQuery = async (tableName, keyConditionExpression, expressionAttributeValues, options = {}) => {
  const params = {
    TableName: tableName,
    KeyConditionExpression: keyConditionExpression,
    ExpressionAttributeValues: expressionAttributeValues,
    ...options
  };
  
  const result = await docClient.send(new QueryCommand(params));
  return {
    items: result.Items || [],
    lastKey: result.LastEvaluatedKey
  };
};

const dbDelete = async (tableName, key) => {
  await docClient.send(new DeleteCommand({
    TableName: tableName,
    Key: key
  }));
};

const dbBatchWrite = async (tableName, items) => {
  const chunks = chunkArray(items, 25);
  
  await Promise.all(
    chunks.map(chunk =>
      docClient.send(new BatchWriteCommand({
        RequestItems: {
          [tableName]: chunk
        }
      }))
    )
  );
};

const dbTransactWrite = async (transactItems) => {
  await docClient.send(new TransactWriteCommand({ TransactItems: transactItems }));
};

module.exports = {
  // DynamoDB
  docClient,
  TABLES,
  dbGet,
  dbPut,
  dbUpdate,
  dbQuery,
  dbDelete,
  dbBatchWrite,
  dbTransactWrite,
  
  // Responses
  response,
  successResponse,
  createdResponse,
  errorResponse,
  
  // JWT
  generateToken,
  verifyToken,
  
  // Password
  hashPassword,
  comparePassword,
  
  // Validation
  validateEmail,
  validatePassword,
  validateRequiredFields,
  
  // Helpers
  generateUUID,
  deterministicHash,
  shuffleArray,
  chunkArray,
  createChatId,
  parseAuthHeader,
  asyncHandler
};