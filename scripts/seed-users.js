const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

const REGION = process.env.AWS_REGION || 'us-east-1';
const STAGE = process.env.STAGE || 'dev';
const USERS_TABLE = `devtinder-users-${STAGE}`;

// Initialize DynamoDB Client
const client = new DynamoDBClient({ region: REGION });
const docClient = DynamoDBDocumentClient.from(client);

// Deterministic hash for sharding
function deterministicHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}

// Sample users data
const sampleUsers = [
  {
    firstName: 'Alice',
    lastName: 'Johnson',
    email: 'alice@example.com',
    password: 'Test@123',
    gender: 'female',
    age: 27,
    city: 'Bangalore',
    country: 'India',
    skills: ['JavaScript', 'React', 'Node.js'],
    about: 'Frontend developer passionate about creating beautiful UIs'
  },
  {
    firstName: 'Bob',
    lastName: 'Smith',
    email: 'bob@example.com',
    password: 'Test@123',
    gender: 'male',
    age: 29,
    city: 'Mumbai',
    country: 'India',
    skills: ['Python', 'Django', 'PostgreSQL'],
    about: 'Backend engineer who loves building scalable systems'
  },
  {
    firstName: 'Charlie',
    lastName: 'Brown',
    email: 'charlie@example.com',
    password: 'Test@123',
    gender: 'male',
    age: 26,
    city: 'Delhi',
    country: 'India',
    skills: ['Java', 'Spring Boot', 'Microservices'],
    about: 'Full-stack developer with a focus on enterprise applications'
  },
  {
    firstName: 'Diana',
    lastName: 'Prince',
    email: 'diana@example.com',
    password: 'Test@123',
    gender: 'female',
    age: 28,
    city: 'Hyderabad',
    country: 'India',
    skills: ['TypeScript', 'Angular', 'AWS'],
    about: 'Cloud architect and frontend specialist'
  },
  {
    firstName: 'Ethan',
    lastName: 'Hunt',
    email: 'ethan@example.com',
    password: 'Test@123',
    gender: 'male',
    age: 30,
    city: 'Pune',
    country: 'India',
    skills: ['Go', 'Kubernetes', 'Docker'],
    about: 'DevOps engineer passionate about automation'
  },
  {
    firstName: 'Fiona',
    lastName: 'Gallagher',
    email: 'fiona@example.com',
    password: 'Test@123',
    gender: 'female',
    age: 25,
    city: 'Chennai',
    country: 'India',
    skills: ['Ruby', 'Rails', 'Redis'],
    about: 'Backend developer who loves solving complex problems'
  },
  {
    firstName: 'George',
    lastName: 'Martin',
    email: 'george@example.com',
    password: 'Test@123',
    gender: 'male',
    age: 31,
    city: 'Bangalore',
    country: 'India',
    skills: ['C++', 'Rust', 'WebAssembly'],
    about: 'Systems programmer focused on performance optimization'
  },
  {
    firstName: 'Hannah',
    lastName: 'Baker',
    email: 'hannah@example.com',
    password: 'Test@123',
    gender: 'female',
    age: 24,
    city: 'Kolkata',
    country: 'India',
    skills: ['Swift', 'iOS', 'UIKit'],
    about: 'Mobile developer building apps for millions of users'
  },
  {
    firstName: 'Ian',
    lastName: 'Malcolm',
    email: 'ian@example.com',
    password: 'Test@123',
    gender: 'male',
    age: 32,
    city: 'Mumbai',
    country: 'India',
    skills: ['Machine Learning', 'TensorFlow', 'Python'],
    about: 'AI/ML engineer working on cutting-edge technology'
  },
  {
    firstName: 'Julia',
    lastName: 'Roberts',
    email: 'julia@example.com',
    password: 'Test@123',
    gender: 'female',
    age: 26,
    city: 'Bangalore',
    country: 'India',
    skills: ['Flutter', 'Dart', 'Firebase'],
    about: 'Cross-platform mobile developer with a creative mindset'
  }
];

async function createUser(userData) {
  const userId = uuidv4();
  const timestamp = Date.now();
  const baseShard = (deterministicHash(userId) % 10) + 1;
  const normalizedEmail = userData.email.toLowerCase().trim();

  // Hash password
  const passwordHash = await bcrypt.hash(userData.password, 10);

  const user = {
    PK: `USER#${userId}`,
    SK: 'PROFILE',
    userId,
    email: normalizedEmail,
    passwordHash,
    firstName: userData.firstName,
    lastName: userData.lastName,
    photoUrl: null,
    about: userData.about,
    skills: userData.skills,
    gender: userData.gender,
    age: userData.age,
    city: userData.city,
    country: userData.country,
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

  try {
    await docClient.send(new PutCommand({
      TableName: USERS_TABLE,
      Item: user,
      ConditionExpression: 'attribute_not_exists(PK)'
    }));
    return { success: true, userId, email: userData.email };
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') {
      return { success: false, email: userData.email, reason: 'Already exists' };
    }
    return { success: false, email: userData.email, reason: error.message };
  }
}

async function seedUsers() {
  console.log('🌱 Seeding DevTinder with test users...\n');
  console.log(`Target Table: ${USERS_TABLE}`);
  console.log(`Region: ${REGION}\n`);

  const results = {
    success: 0,
    failed: 0,
    skipped: 0
  };

  for (const userData of sampleUsers) {
    process.stdout.write(`Creating user: ${userData.email}... `);
    
    const result = await createUser(userData);
    
    if (result.success) {
      console.log(`✅ Created (ID: ${result.userId.substring(0, 8)}...)`);
      results.success++;
    } else if (result.reason === 'Already exists') {
      console.log(`⚠️  Skipped (already exists)`);
      results.skipped++;
    } else {
      console.log(`❌ Failed (${result.reason})`);
      results.failed++;
    }
    
    // Small delay to avoid throttling
    await new Promise(resolve => setTimeout(resolve, 200));
  }

  console.log('\n========================================');
  console.log('✨ Seeding Complete!\n');
  console.log(`✅ Successfully created: ${results.success}`);
  console.log(`⚠️  Skipped (existing): ${results.skipped}`);
  console.log(`❌ Failed: ${results.failed}`);
  console.log('========================================\n');

  if (results.success > 0) {
    console.log('📝 Test Credentials:');
    console.log('Email: alice@example.com');
    console.log('Password: Test@123\n');
    console.log('You can use these credentials to test the API endpoints.');
  }
}

// Run seeding
seedUsers().catch(error => {
  console.error('❌ Seeding failed:', error);
  process.exit(1);
});