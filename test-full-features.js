const WebSocket = require('ws');

// --- CONFIGURATION ---
// NOTE: Your provided URLs have a double path "/dev/dev". 
// This usually happens if the stage is defined in the path AND the custom domain mapping.
const API_BASE_URL = 'https://6euakxu4bh.execute-api.us-east-1.amazonaws.com/dev/';
const WS_URL = 'wss://vxk5oyzpe3.execute-api.us-east-1.amazonaws.com/dev';

// --- UTILS ---
async function apiCall(method, endpoint, body = null, token = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const options = { method, headers };
    if (body) options.body = JSON.stringify(body);

    const response = await fetch(`${API_BASE_URL}${endpoint}`, options);
    const data = await response.json();
    
    return { status: response.status, data };
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// --- MAIN TEST FLOW ---
async function runFullTest() {
    console.log('🚀 STARTING DEVTINDER FULL FEATURE TEST\n');

    try {
        // ==========================================
        // 1. AUTHENTICATION & PROFILES
        // ==========================================
        console.log('--- 1. AUTHENTICATION & PROFILES ---');

        // Generate random emails to ensure uniqueness
        const timestamp = Date.now();
        const user1Email = `alice_${timestamp}@test.com`;
        const user2Email = `bob_${timestamp}@test.com`;

        // 1.1 Sign up User A (Alice)
        console.log(`\n[POST] Signing up Alice (${user1Email})...`);
        const user1Signup = await apiCall('POST', '/auth/signup', {
            firstName: 'Alice', lastName: 'Wonder', email: user1Email, password: 'Password@123',
            gender: 'female', age: 25, skills: ['Javascript', 'React'], city: 'New York', country: 'USA'
        });
        if (user1Signup.status !== 201) throw new Error(`Alice Signup Failed: ${JSON.stringify(user1Signup.data)}`);
        const token1 = user1Signup.data.data.token;
        const user1Id = user1Signup.data.data.userId;
        console.log('✅ Alice Signed Up');

        // 1.2 Sign up User B (Bob)
        console.log(`\n[POST] Signing up Bob (${user2Email})...`);
        const user2Signup = await apiCall('POST', '/auth/signup', {
            firstName: 'Bob', lastName: 'Builder', email: user2Email, password: 'Password@123',
            gender: 'male', age: 28, skills: ['Python', 'Django'], city: 'San Francisco', country: 'USA'
        });
        if (user2Signup.status !== 201) throw new Error(`Bob Signup Failed: ${JSON.stringify(user2Signup.data)}`);
        const token2 = user2Signup.data.data.token;
        const user2Id = user2Signup.data.data.userId;
        console.log('✅ Bob Signed Up');

        // 1.3 Login Check
        console.log(`\n[POST] Testing Login for Alice...`);
        const loginCheck = await apiCall('POST', '/auth/login', { email: user1Email, password: 'Password@123' });
        if (loginCheck.status !== 200) throw new Error('Login Failed');
        console.log('✅ Login Success');

        // 1.4 Edit Profile
        console.log(`\n[PATCH] Alice updates profile...`);
        const editRes = await apiCall('PATCH', '/profile/edit', { about: 'I love coding!' }, token1);
        if (editRes.status !== 200) throw new Error('Profile Edit Failed');
        console.log('✅ Profile Updated');

        // 1.5 Get Feed
        console.log(`\n[GET] Bob checks the feed...`);
        const feedRes = await apiCall('GET', '/feed?limit=10', null, token2);
        const foundAlice = feedRes.data.data.users.some(u => u.userId === user1Id);
        console.log(foundAlice ? '✅ Alice found in Bob\'s feed' : '⚠️ Alice not found in first page of feed (Normal if many users exist)');

        // ==========================================
        // 2. CONNECTIONS
        // ==========================================
        console.log('\n--- 2. CONNECTIONS ---');

        // 2.1 Bob sends "Interested" request to Alice
        console.log(`\n[POST] Bob sends connection request to Alice...`);
        const reqRes = await apiCall('POST', `/request/send/interested/${user1Id}`, null, token2);
        if (reqRes.status !== 200) throw new Error(`Send Request Failed: ${JSON.stringify(reqRes.data)}`);
        console.log('✅ Request Sent');

        // 2.2 Alice checks received requests
        console.log(`\n[GET] Alice checks received requests...`);
        const receivedRes = await apiCall('GET', '/request?status=interested', null, token1);
        const hasRequestFromBob = receivedRes.data.data.requests.some(r => r.fromUserId === user2Id);
        if (!hasRequestFromBob) throw new Error('Alice did not see Bob\'s request');
        console.log('✅ Alice sees Bob\'s request');

        // 2.3 Alice accepts the request
        console.log(`\n[POST] Alice accepts Bob's request...`);
        const reviewRes = await apiCall('POST', `/request/review/accepted/${user2Id}`, null, token1);
        if (reviewRes.status !== 200) throw new Error('Review Request Failed');
        console.log('✅ Connection Accepted (They are now Friends)');

        // 2.4 Verify Connection List
        console.log(`\n[GET] Checking Alice's connections...`);
        const connRes = await apiCall('GET', '/user/connections', null, token1);
        const isConnected = connRes.data.data.connections.some(c => c.userId === user2Id);
        if (!isConnected) throw new Error('Bob not found in Alice\'s connection list');
        console.log('✅ Bob appears in Alice\'s connections');

        // ==========================================
        // 3. REAL-TIME CHAT (WEBSOCKET)
        // ==========================================
        console.log('\n--- 3. REAL-TIME CHAT (WEBSOCKET) ---');

        // Helper to connect WS
        const connectWS = (token, user) => {
            return new Promise((resolve, reject) => {
                const ws = new WebSocket(`${WS_URL}?token=${token}`);
                ws.on('open', () => {
                    console.log(`   🔌 ${user} Connected to WS`);
                    resolve(ws);
                });
                ws.on('error', (err) => reject(err));
            });
        };

        // 3.1 Connect both users
        console.log(`\n[WS] Connecting users to WebSocket...`);
        const wsAlice = await connectWS(token1, 'Alice');
        const wsBob = await connectWS(token2, 'Bob');

        // 3.2 Setup message listener for Alice
        const messagePromise = new Promise((resolve) => {
            wsAlice.on('message', (data) => {
                const msg = JSON.parse(data);
                if (msg.type === 'newMessage') {
                    console.log(`   📩 Alice received: "${msg.data.message}" from Bob`);
                    resolve(msg);
                }
            });
        });

        // 3.3 Bob sends message to Alice
        const chatMsg = "Hello Alice, nice to meet you!";
        console.log(`\n[WS] Bob sending message: "${chatMsg}"`);
        wsBob.send(JSON.stringify({
            action: 'sendMessage',
            data: { receiverId: user1Id, message: chatMsg }
        }));

        // Wait for Alice to receive it
        await messagePromise;
        console.log('✅ WebSocket Message Delivered');

        // Close sockets
        wsAlice.close();
        wsBob.close();

        // 3.4 Check Chat History (REST API)
        // ChatID is sorted user IDs joined by underscore
        const chatId = [user1Id, user2Id].sort().join('_');
        
        // Small delay for DB consistency
        await sleep(1000); 

        console.log(`\n[GET] Checking Chat History via API...`);
        const historyRes = await apiCall('GET', `/chat/history/${chatId}`, null, token1);
        const savedMsg = historyRes.data.data.messages.find(m => m.message === chatMsg);
        
        if (!savedMsg) throw new Error('Message not found in history DB');
        console.log('✅ Message persisted in History DB');

        // 3.5 Mark as Read
        console.log(`\n[POST] Alice marks message as read...`);
        const readRes = await apiCall('POST', `/chat/read/${chatId}`, { messageIds: [savedMsg.SK] }, token1);
        // Note: The SK in the history response usually contains the messageId needed. 
        // If your API expects just IDs, you might need to adjust based on what getChatHistory returns.
        // Based on your code, it expects message IDs or SKs.
        if (readRes.status === 200) console.log('✅ Message marked as read');
        else console.log('⚠️ Mark as read response:', readRes.status);

        // ==========================================
        // 4. PAYMENTS
        // ==========================================
        console.log('\n--- 4. PAYMENTS ---');

        // 4.1 Create Payment Order
        console.log(`\n[POST] Alice creates a Premium Payment Order...`);
        const payRes = await apiCall('POST', '/payment/create', { membershipTier: 'gold', amount: 999 }, token1);
        if (payRes.status !== 200) throw new Error(`Payment Create Failed: ${JSON.stringify(payRes.data)}`);
        
        const orderId = payRes.data.data.orderId;
        console.log(`✅ Order Created: ${orderId}`);

        // 4.2 Webhook Trigger (Simulating Razorpay callback)
        console.log(`\n[POST] Simulating Razorpay Webhook (Success)...`);
        const webhookPayload = {
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_simulated_123",
                        notes: {
                            orderId: orderId,
                            userId: user1Id,
                            membershipTier: "gold"
                        }
                    }
                }
            }
        };

        // Using fetch directly as this doesn't need a token header usually, but requires specific signature headers in prod
        // In your dev code, signature verification might be commented out or loose.
        const webhookRes = await fetch(`${API_BASE_URL}/payment/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(webhookPayload)
        });

        if (webhookRes.status === 200) console.log('✅ Webhook Processed Successfully');
        else throw new Error('Webhook Failed');

        // 4.3 Verify Premium Status
        await sleep(1000); // Wait for DB update
        console.log(`\n[GET] Verifying Alice's Profile is now Premium...`);
        const profileCheck = await apiCall('GET', '/profile/view', null, token1);
        if (profileCheck.data.data.isPremium === true) {
            console.log('✅ Alice is now a PREMIUM User');
        } else {
            throw new Error('Alice is still free tier after payment');
        }

        // 4.4 Payment History
        console.log(`\n[GET] Checking Payment History...`);
        const historyPayRes = await apiCall('GET', '/payment/history', null, token1);
        if (historyPayRes.data.data.payments.length > 0) console.log('✅ Payment History Verified');
        else throw new Error('Payment missing from history');

        // ==========================================
        // FINISH
        // ==========================================
        console.log('\n=============================================');
        console.log('🎉 ALL TESTS PASSED SUCCESSFULLY!');
        console.log('=============================================');

    } catch (error) {
        console.error('\n❌ TEST FAILED');
        console.error(error);
    }
}

// Run the test
runFullTest();