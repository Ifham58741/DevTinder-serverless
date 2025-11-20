# 🚀 DevTinder Backend - Production Ready

A serverless dating platform for developers built with AWS Lambda, DynamoDB, API Gateway, and WebSocket.

## 📋 Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Deployment](#deployment)
- [Testing](#testing)
- [API Documentation](#api-documentation)
- [Architecture](#architecture)
- [Cost Estimation](#cost-estimation)

## ✨ Features

- **Authentication**: JWT-based secure authentication with bcrypt password hashing
- **User Profiles**: Create and manage developer profiles with skills and preferences
- **Smart Feed**: Algorithmic user discovery with rotating shards
- **Connections**: Swipe-based connection system (interested/ignored)
- **Real-time Chat**: WebSocket-powered instant messaging
- **Payments**: Razorpay integration for premium memberships
- **Event-Driven**: DynamoDB Streams for async notifications

## 🛠 Tech Stack

- **Compute**: AWS Lambda (Node.js 20.x on ARM64)
- **Database**: DynamoDB with GSIs
- **API**: API Gateway (REST + WebSocket)
- **Authentication**: JWT + Custom Authorizer
- **IaC**: Serverless Framework
- **Language**: JavaScript (Node.js)

## 📦 Prerequisites

Before you begin, ensure you have:

1. **Node.js** (v20 or higher)
   ```bash
   node --version  # Should be v20.x.x or higher
   ```

2. **AWS CLI** (v2)
   ```bash
   aws --version
   aws configure  # Set up credentials
   ```

3. **Serverless Framework**
   ```bash
   npm install -g serverless
   serverless --version
   ```

4. **AWS Account** with appropriate permissions

## 🚀 Quick Start

### 1. Clone and Install

```bash
# Clone the repository
git clone <your-repo-url>
cd devtinder-backend

# Install root dependencies
npm install

# Install Lambda Layer dependencies
cd layers/shared/nodejs
npm install
cd ../../..
```

### 2. Setup AWS Secrets

```bash
# Set environment variables
export JWT_SECRET="your-super-secret-jwt-key-at-least-32-characters-long"
export RAZORPAY_KEY_ID="rzp_test_xxxxx"
export RAZORPAY_KEY_SECRET="your_razorpay_secret"

# Store in AWS SSM Parameter Store
node scripts/setup-secrets.js
```

### 3. Deploy to AWS

```bash
# Deploy to dev environment
serverless deploy --stage dev --region us-east-1

# Or use the deployment script
chmod +x scripts/deploy.sh
./scripts/deploy.sh dev us-east-1
```

### 4. Seed Test Data (Optional)

```bash
# Create sample users for testing
node scripts/seed-users.js
```

### 5. Test the API

```bash
# Set the API URL from deployment output
export API_URL="https://your-api-id.execute-api.us-east-1.amazonaws.com/dev"

# Run tests
node scripts/test-endpoints.js
```

## 📚 Deployment

### Development Environment

```bash
serverless deploy --stage dev --region us-east-1
```

### Production Environment

```bash
# Update secrets for production
export JWT_SECRET="production-secret-key"
export RAZORPAY_KEY_ID="rzp_live_xxxxx"
export RAZORPAY_KEY_SECRET="production_secret"

node scripts/setup-secrets.js

# Deploy
serverless deploy --stage prod --region us-east-1
```

### View Deployment Info

```bash
serverless info --stage dev
```

### Remove Deployment

```bash
serverless remove --stage dev
```

## 🧪 Testing

### Test Endpoints with Postman

1. Import the API endpoints
2. Use the deployed API URL
3. Test credentials (after seeding):
   - Email: `alice@example.com`
   - Password: `Test@123`

### Manual API Testing

#### 1. Sign Up
```bash
curl -X POST https://your-api-url/dev/auth/signup \
  -H "Content-Type: application/json" \
  -d '{
    "firstName": "Test",
    "lastName": "User",
    "email": "test@example.com",
    "password": "Test@123!",
    "gender": "male",
    "age": 28,
    "skills": ["JavaScript", "Node.js"],
    "city": "Bangalore",
    "country": "India"
  }'
```

#### 2. Login
```bash
curl -X POST https://your-api-url/dev/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com",
    "password": "Test@123!"
  }'
```

#### 3. Get Profile (Protected)
```bash
curl -X GET https://your-api-url/dev/profile/view \
  -H "Authorization: Bearer YOUR_JWT_TOKEN"
```

#### 4. Get Feed
```bash
curl -X GET "https://your-api-url/dev/feed?limit=10" \
  -H "Authorization: Bearer YOUR_JWT_TOKEN"
```

### View Logs

```bash
# Auth function logs
serverless logs -f auth -t

# User function logs
serverless logs -f user -t

# WebSocket logs
serverless logs -f wsMessage -t
```

## 📖 API Documentation

### Authentication Endpoints

| Method | Endpoint | Description | Auth Required |
|--------|----------|-------------|---------------|
| POST | `/auth/signup` | Create new account | No |
| POST | `/auth/login` | Login to account | No |
| POST | `/auth/logout` | Logout | Yes |

### User Profile Endpoints

| Method | Endpoint | Description | Auth Required |
|--------|----------|-------------|---------------|
| GET | `/profile/view` | Get own profile | Yes |
| PATCH | `/profile/edit` | Update profile | Yes |
| GET | `/feed` | Get user discovery feed | Yes |

### Connection Endpoints

| Method | Endpoint | Description | Auth Required |
|--------|----------|-------------|---------------|
| POST | `/request/send/{status}/{toUserId}` | Send connection request | Yes |
| POST | `/request/review/{status}/{requestId}` | Accept/reject request | Yes |
| GET | `/request` | Get received requests | Yes |
| GET | `/user/connections` | Get all connections | Yes |

### Chat Endpoints

| Method | Endpoint | Description | Auth Required |
|--------|----------|-------------|---------------|
| GET | `/chat/inbox` | Get all conversations | Yes |
| GET | `/chat/history/{chatId}` | Get chat history | Yes |
| POST | `/chat/read/{chatId}` | Mark messages as read | Yes |

### Payment Endpoints

| Method | Endpoint | Description | Auth Required |
|--------|----------|-------------|---------------|
| POST | `/payment/create` | Create payment order | Yes |
| POST | `/payment/webhook` | Razorpay webhook | No |
| GET | `/payment/history` | Get payment history | Yes |

### WebSocket API

- **Connection**: `wss://your-ws-url/dev?token=YOUR_JWT_TOKEN`
- **Actions**: `sendMessage`, `ping`

## 🏗 Architecture

```
┌─────────────┐
│   Client    │
└──────┬──────┘
       │
       ├─────────────────┬──────────────────┐
       │                 │                  │
┌──────▼──────┐   ┌─────▼──────┐   ┌──────▼─────┐
│ API Gateway │   │ WebSocket  │   │  Razorpay  │
│   (REST)    │   │     API    │   │  Webhook   │
└──────┬──────┘   └─────┬──────┘   └──────┬─────┘
       │                 │                  │
┌──────▼─────────────────▼──────────────────▼─────┐
│              AWS Lambda Functions               │
│  Auth │ User │ Connection │ Chat │ Payment     │
└──────┬─────────────────┬──────────────────┬─────┘
       │                 │                  │
┌──────▼─────────────────▼──────────────────▼─────┐
│              DynamoDB Tables                    │
│  Users │ Connections │ Chats │ Payments │ WS   │
└──────┬──────────────────────────────────────────┘
       │
┌──────▼──────┐
│  Streams    │
│ Processor   │
└─────────────┘
```

### Database Design

- **Single-Table Design** with 5 tables
- **GSIs** for efficient queries
- **DynamoDB Streams** for async processing
- **TTL** for WebSocket cleanup

## 💰 Cost Estimation

### For 1,000 Active Users (Monthly)

| Service | Usage | Cost |
|---------|-------|------|
| DynamoDB | 50M reads, 10M writes | $0 (free tier) |
| Lambda | 500K invocations | $0 (free tier) |
| API Gateway | 1M requests | $0 (free tier) |
| WebSocket | 100K messages | ~$0.10 |
| CloudWatch Logs | 5 GB | ~$2.50 |
| **Total** | | **~$2-3/month** |

### Free Tier Coverage

- ✅ DynamoDB: 25 GB storage + 25 RCU/WCU
- ✅ Lambda: 1M requests + 400K GB-seconds
- ✅ API Gateway: 1M REST API calls
- ✅ CloudWatch: 5 GB logs

## 🔒 Security Features

- ✅ JWT authentication with 7-day expiration
- ✅ Password hashing with bcrypt (10 rounds)
- ✅ Custom Lambda authorizer
- ✅ CORS enabled
- ✅ Input validation
- ✅ Conditional writes (idempotency)
- ✅ Rate limiting ready
- ✅ Razorpay signature verification

## 📊 Monitoring

### CloudWatch Dashboards

```bash
# View in AWS Console
https://console.aws.amazon.com/cloudwatch
```

### Key Metrics

- Lambda invocations
- DynamoDB read/write capacity
- API Gateway requests
- Error rates
- Latency (P50, P95, P99)

### Alarms (Recommended)

```bash
# Lambda errors
- Threshold: > 10 errors/5min
- Action: SNS notification

# DynamoDB throttling
- Threshold: > 0 throttles
- Action: SNS notification

# API Gateway 5xx errors
- Threshold: > 5%
- Action: SNS notification
```

## 🐛 Troubleshooting

### Common Issues

1. **Deployment fails with "secrets not found"**
   ```bash
   node scripts/setup-secrets.js
   ```

2. **Lambda timeout errors**
   - Check DynamoDB table indices
   - Review CloudWatch logs
   - Increase timeout in serverless.yml

3. **WebSocket connection fails**
   - Ensure JWT is in query parameter
   - Check connection timeout settings

4. **"Already exists" errors**
   - Check for duplicate emails
   - Verify idempotency logic

### Debug Mode

```bash
# Enable verbose logging
export SLS_DEBUG=*
serverless deploy --stage dev --verbose
```

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test thoroughly
5. Submit a pull request

## 📄 License

MIT License - see LICENSE file

## 📞 Support

- **Documentation**: See `/docs` folder
- **Issues**: GitHub Issues
- **Email**: support@devtinder.com

---

**Built with ❤️ for the developer community**