const {
  TABLES,
  dbGet,
  dbUpdate,
  dbQuery,
  successResponse,
  errorResponse,
  validateRequiredFields,
  shuffleArray,
  asyncHandler
} = require('/opt/nodejs/utils');

// ==================== VIEW PROFILE ====================
const viewProfile = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId;
  
  const user = await dbGet(TABLES.USERS, {
    PK: `USER#${userId}`,
    SK: 'PROFILE'
  });
  
  if (!user) {
    return errorResponse(404, 'PROFILE_NOT_FOUND', 'Profile not found');
  }
  
  // Remove sensitive data
  const { passwordHash, _baseShard, GSI1PK, GSI2PK, GSI2SK, PK, SK, ...profile } = user;
  
  return successResponse(profile, 'Profile retrieved successfully');
});

// ==================== EDIT PROFILE ====================
const editProfile = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId;
  const body = JSON.parse(event.body);
  
  // Allowed fields for update
  const allowedFields = [
    'firstName',
    'lastName',
    'photoUrl',
    'about',
    'skills',
    'age',
    'city',
    'country'
  ];
  
  // Filter only allowed fields
  const updates = {};
  Object.keys(body).forEach(key => {
    if (allowedFields.includes(key)) {
      updates[key] = body[key];
    }
  });
  
  if (Object.keys(updates).length === 0) {
    return errorResponse(400, 'NO_VALID_FIELDS', 'No valid fields to update');
  }
  
  // Validate age if provided
  if (updates.age && (updates.age < 18 || updates.age > 100)) {
    return errorResponse(400, 'INVALID_AGE', 'Age must be between 18 and 100');
  }
  
  // Build update expression
  const updateExpression = [];
  const expressionAttributeValues = {};
  const expressionAttributeNames = {};
  
  Object.keys(updates).forEach(key => {
    updateExpression.push(`#${key} = :${key}`);
    expressionAttributeNames[`#${key}`] = key;
    expressionAttributeValues[`:${key}`] = updates[key];
  });
  
  // Add updatedAt
  updateExpression.push('#updatedAt = :updatedAt');
  expressionAttributeNames['#updatedAt'] = 'updatedAt';
  expressionAttributeValues[':updatedAt'] = new Date().toISOString();
  
  // Update profile
  const updatedUser = await dbUpdate(
    TABLES.USERS,
    { PK: `USER#${userId}`, SK: 'PROFILE' },
    `SET ${updateExpression.join(', ')}`,
    expressionAttributeValues,
    expressionAttributeNames,
    'attribute_exists(PK)'
  );
  
  // Remove sensitive data
  const { passwordHash, _baseShard, GSI1PK, GSI2PK, GSI2SK, PK, SK, ...profile } = updatedUser;
  
  return successResponse(profile, 'Profile updated successfully');
});

// ==================== GET FEED (SMART SHARDING FIX) ====================
const getFeed = asyncHandler(async (event) => {
  const userId = event.requestContext.authorizer.userId;
  const queryParams = event.queryStringParameters || {};
  
  // Pagination params
  // Note: In a sharded system, 'page' is essentially an offset for the shard rotation
  const page = parseInt(queryParams.page) || 0;
  const limit = Math.min(parseInt(queryParams.limit) || 20, 50);
  
  // Optional filters
  const filters = {
    city: queryParams.city,
    minAge: queryParams.minAge ? parseInt(queryParams.minAge) : null,
    maxAge: queryParams.maxAge ? parseInt(queryParams.maxAge) : null,
    skills: queryParams.skills ? queryParams.skills.split(',').map(s => s.trim()) : []
  };
  
  // 1. Get user's base shard
  const userProfile = await dbGet(TABLES.USERS, {
    PK: `USER#${userId}`,
    SK: 'PROFILE'
  });
  
  if (!userProfile) {
    return errorResponse(404, 'USER_NOT_FOUND', 'User not found');
  }
  
  const baseShard = userProfile._baseShard || 1;
  
  // 2. Get exclusion set (Who to ignore)
  const exclusionSet = await getExclusionSet(userId);
  
  let allCandidates = [];
  let shardsChecked = 0;
  let currentShardIndex = page; 

  // 3. LOOP through shards until we fill the limit or check all shards
  // This fixes the "Empty Shard" issue in Dev/Testing
  while (allCandidates.length < limit && shardsChecked < 10) {
    
    const queryShard = ((baseShard + currentShardIndex) % 10) + 1;
    
    // Query DynamoDB for this specific shard
    const feedResponse = await dbQuery(
      TABLES.USERS,
      'GSI2PK = :shard',
      { ':shard': `FEED#ACTIVE#SHARD${queryShard}` },
      {
        IndexName: 'FeedIndex',
        Limit: 50, // Fetch more than needed to account for filtering
        ScanIndexForward: false
      }
    );
    
    // Filter the results from this shard
    const validUsers = feedResponse.items.filter(user => {
      // Exclude self and connected users
      if (exclusionSet.has(user.userId)) return false;
      if (user.userId === userId) return false;
      
      // Apply city filter
      if (filters.city && user.city !== filters.city) return false;
      
      // Apply age filter
      if (filters.minAge && user.age < filters.minAge) return false;
      if (filters.maxAge && user.age > filters.maxAge) return false;
      
      // Apply skills filter
      if (filters.skills.length > 0) {
        const hasSkill = filters.skills.some(s => 
          user.skills && user.skills.includes(s)
        );
        if (!hasSkill) return false;
      }
      
      return true;
    });

    // Add valid users to our master list
    allCandidates = [...allCandidates, ...validUsers];
    
    shardsChecked++;
    currentShardIndex++;
  }
  
  // 4. Final Shuffle & Slice
  let finalUsers = shuffleArray(allCandidates);
  finalUsers = finalUsers.slice(0, limit);
  
  // Clean up response
  const cleanUsers = finalUsers.map(user => ({
    userId: user.userId,
    firstName: user.firstName,
    lastName: user.lastName,
    photoUrl: user.photoUrl,
    age: user.age,
    city: user.city,
    skills: user.skills,
    about: user.about,
    gender: user.gender
  }));
  
  // Determine pagination info
  const hasMore = allCandidates.length > limit;
  
  return successResponse({
    users: cleanUsers,
    nextPage: hasMore ? page + 1 : null,
    shard: ((baseShard + page) % 10) + 1, // Just for reference
    hasMore
  }, 'Feed retrieved successfully');
});

// Helper: Get exclusion set (users to exclude from feed)
const getExclusionSet = async (userId) => {
  // Get all outgoing requests (any status)
  const result = await dbQuery(
    TABLES.CONNECTIONS,
    'PK = :user AND begins_with(SK, :prefix)',
    {
      ':user': `USER#${userId}`,
      ':prefix': 'REQUEST#'
    },
    {
      ProjectionExpression: 'toUserId'
    }
  );
  
  const excluded = new Set(result.items.map(item => item.toUserId));
  excluded.add(userId); // Exclude self
  
  return excluded;
};

// ==================== MAIN HANDLER ====================
exports.handler = async (event) => {
  console.log('User Event:', JSON.stringify(event, null, 2));
  
  const path = event.path || event.requestContext?.resourcePath;
  const method = event.httpMethod;
  
  try {
    if (path.includes('/profile/view') && method === 'GET') {
      return await viewProfile(event);
    }
    
    if (path.includes('/profile/edit') && method === 'PATCH') {
      return await editProfile(event);
    }
    
    if (path.includes('/feed') && method === 'GET') {
      return await getFeed(event);
    }
    
    return errorResponse(404, 'NOT_FOUND', 'Endpoint not found');
    
  } catch (error) {
    console.error('Unhandled error:', error);
    return errorResponse(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  }
};