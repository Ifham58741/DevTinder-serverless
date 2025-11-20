const {
  TABLES,
  dbGet,
  dbPut,
  dbQuery,
  dbUpdate,
  successResponse,
  createdResponse,
  errorResponse,
  generateToken,
  hashPassword,
  comparePassword,
  validateEmail,
  validatePassword,
  validateRequiredFields,
  generateUUID,
  deterministicHash,
  asyncHandler
} = require('/opt/nodejs/utils');

// ==================== SIGNUP ====================
const signup = asyncHandler(async (event) => {
  const body = JSON.parse(event.body);
  
  // Validate required fields
  validateRequiredFields(body, ['firstName', 'lastName', 'email', 'password', 'gender', 'age', 'skills', 'city', 'country']);
  
  const { firstName, lastName, email, password, gender, age, skills, city, country, about } = body;
  
  // Validate email format
  if (!validateEmail(email)) {
    return errorResponse(400, 'INVALID_EMAIL', 'Invalid email format');
  }
  
  // Validate password strength
  if (!validatePassword(password)) {
    return errorResponse(400, 'WEAK_PASSWORD', 'Password must be at least 8 characters with uppercase, lowercase, number and special character');
  }
  
  // Validate age
  if (age < 18 || age > 100) {
    return errorResponse(400, 'INVALID_AGE', 'Age must be between 18 and 100');
  }
  
  // Check if email already exists
  const normalizedEmail = email.toLowerCase().trim();
  const existingUser = await dbQuery(
    TABLES.USERS,
    'GSI1PK = :email',
    { ':email': `EMAIL#${normalizedEmail}` },
    { IndexName: 'EmailIndex', Limit: 1 }
  );
  
  if (existingUser.items.length > 0) {
    return errorResponse(400, 'EMAIL_EXISTS', 'Email already registered');
  }
  
  // Hash password
  const passwordHash = await hashPassword(password);
  
  // Generate userId and shard
  const userId = generateUUID();
  const timestamp = Date.now();
  const baseShard = (deterministicHash(userId) % 10) + 1;
  
  // Create user item
  const user = {
    PK: `USER#${userId}`,
    SK: 'PROFILE',
    userId,
    email: normalizedEmail,
    passwordHash,
    firstName,
    lastName,
    photoUrl: body.photoUrl || null,
    about: about || '',
    skills: Array.isArray(skills) ? skills : [],
    gender,
    age,
    city: city || 'GLOBAL',
    country: country || 'GLOBAL',
    status: 'active',
    isPremium: false,
    membershipTier: 'free',
    lastLogin: new Date().toISOString(),
    connectionStats: {
      sentCount: 0,
      receivedCount: 0,
      friendsCount: 0
    },
    GSI1PK: `EMAIL#${normalizedEmail}`,
    GSI2PK: `FEED#ACTIVE#SHARD${baseShard}`,
    GSI2SK: `${timestamp}#${userId}`,
    _baseShard: baseShard,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  
  // Save to database with condition to prevent duplicates
  try {
    await dbPut(TABLES.USERS, user, 'attribute_not_exists(PK)');
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') {
      return errorResponse(409, 'USER_EXISTS', 'User already exists');
    }
    throw error;
  }
  
  // Generate JWT
  const token = generateToken(userId, normalizedEmail);
  
  return createdResponse(
    { userId, token },
    'Account created successfully'
  );
});

// ==================== LOGIN ====================
const login = asyncHandler(async (event) => {
  const body = JSON.parse(event.body);
  
  validateRequiredFields(body, ['email', 'password']);
  
  const { email, password } = body;
  const normalizedEmail = email.toLowerCase().trim();
  
  // Find user by email
  const result = await dbQuery(
    TABLES.USERS,
    'GSI1PK = :email',
    { ':email': `EMAIL#${normalizedEmail}` },
    { IndexName: 'EmailIndex', Limit: 1 }
  );
  
  if (result.items.length === 0) {
    return errorResponse(404, 'USER_NOT_FOUND', 'User not found');
  }
  
  const user = result.items[0];
  
  // Verify password
  const isValidPassword = await comparePassword(password, user.passwordHash);
  
  if (!isValidPassword) {
    return errorResponse(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }
  
  // Update last login
  await dbUpdate(
    TABLES.USERS,
    { PK: `USER#${user.userId}`, SK: 'PROFILE' },
    'SET lastLogin = :now',
    { ':now': new Date().toISOString() }
  );
  
  // Generate JWT
  const token = generateToken(user.userId, normalizedEmail);
  
  // Remove sensitive data
  const { passwordHash, ...userWithoutPassword } = user;
  
  return successResponse({
    userId: user.userId,
    token,
    user: {
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      isPremium: user.isPremium
    }
  }, 'Login successful');
});

// ==================== LOGOUT ====================
const logout = asyncHandler(async (event) => {
  // JWT is stateless, so logout is handled client-side by deleting token
  // This endpoint exists for completeness and could be used for token blacklisting
  
  return successResponse(null, 'Logged out successfully');
});

// ==================== MAIN HANDLER ====================
exports.handler = async (event) => {
  console.log('Auth Event:', JSON.stringify(event, null, 2));
  
  const path = event.path || event.requestContext?.resourcePath;
  const method = event.httpMethod;
  
  try {
    if (path.includes('/auth/signup') && method === 'POST') {
      return await signup(event);
    }
    
    if (path.includes('/auth/login') && method === 'POST') {
      return await login(event);
    }
    
    if (path.includes('/auth/logout') && method === 'POST') {
      return await logout(event);
    }
    
    return errorResponse(404, 'NOT_FOUND', 'Endpoint not found');
    
  } catch (error) {
    console.error('Unhandled error:', error);
    return errorResponse(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  }
};