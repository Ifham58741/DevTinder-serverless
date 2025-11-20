const { SSMClient, PutParameterCommand } = require('@aws-sdk/client-ssm');

const ssmClient = new SSMClient({ region: process.env.AWS_REGION || 'us-east-1' });

const secrets = [
  {
    Name: '/devtinder/dev/jwt-secret',
    Value: process.env.JWT_SECRET || 'mdifhamullah123@',
    Description: 'JWT secret for DevTinder dev environment',
    Type: 'SecureString'
  },
  {
    Name: '/devtinder/dev/razorpay-key-id',
    Value: process.env.RAZORPAY_KEY_ID || 'rzp_test_xxxxx',
    Description: 'Razorpay Key ID',
    Type: 'String'
  },
  {
    Name: '/devtinder/dev/razorpay-key-secret',
    Value: process.env.RAZORPAY_KEY_SECRET || 'your_razorpay_secret',
    Description: 'Razorpay Key Secret',
    Type: 'SecureString'
  }
];

async function setupSecrets() {
  console.log('🔐 Setting up AWS SSM Parameters...\n');

  for (const secret of secrets) {
    try {
      await ssmClient.send(new PutParameterCommand({
        ...secret,
        Overwrite: true
      }));
      console.log(`✅ Created: ${secret.Name}`);
    } catch (error) {
      console.error(`❌ Failed to create ${secret.Name}:`, error.message);
    }
  }

  console.log('\n✨ Secrets setup complete!');
  console.log('\n⚠️  IMPORTANT: Update the JWT_SECRET in production!');
  console.log('   Set environment variables before deployment:');
  console.log('   export JWT_SECRET="your-secure-secret"');
  console.log('   export RAZORPAY_KEY_ID="rzp_live_xxx"');
  console.log('   export RAZORPAY_KEY_SECRET="your_secret"\n');
}

setupSecrets().catch(console.error);