import admin from 'firebase-admin';

// Initialize Firebase Admin SDK
const serviceAccount = require('../serviceAccountKey.json'); // You'll need to provide your own service account key

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: `https://${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.firebaseio.com`,
});

const db = admin.firestore();

async function seedDatabase() {
  try {
    // Seed admin user
    const adminUser = {
      username: 'admin',
      role: 'admin',
      doorIds: [],
    };
    await db.collection('employees').doc('admin').set(adminUser);
    console.log('Admin user seeded successfully.');

    // Seed sample door
    const sampleDoor = {
      name: 'Main Entrance',
      location: 'Building A',
    };
    await db.collection('doors').add(sampleDoor);
    console.log('Sample door seeded successfully.');

    process.exit(0);
  } catch (error) {
    console.error('Error seeding database:', error);
    process.exit(1);
  }
}

seedDatabase();
