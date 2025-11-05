import admin from "firebase-admin";
import { getFirestore } from "firebase-admin/firestore";
import * as dotenv from "dotenv";

dotenv.config({ path: "./.env" });

// IMPORTANT: Set the GOOGLE_APPLICATION_CREDENTIALS environment variable
// to the path of your service account key file.
if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error("Error: GOOGLE_APPLICATION_CREDENTIALS environment variable not set.");
    process.exit(1);
}

admin.initializeApp({
  credential: admin.credential.applicationDefault(),
});

const db = getFirestore();

async function seed() {
  console.log("Starting database seed...");

  // 1. Create a sample admin user
  const adminEmail = "admin@example.com";
  const adminPassword = "strongpassword"; // Only for initial setup, user should change
  let adminUid: string;

  try {
    const adminUser = await admin.auth().createUser({
      email: adminEmail,
      password: adminPassword,
      displayName: "Admin User",
    });
    adminUid = adminUser.uid;
    await admin.auth().setCustomUserClaims(adminUid, { role: "admin" });

    await db.collection("employees").doc(adminUid).set({
      firstName: "Admin",
      lastName: "User",
      email: adminEmail,
      role: "admin",
      status: "active",
      createdAt: new Date(),
    });
    console.log(`Successfully created admin user: ${adminEmail}`);

  } catch (error: any) {
    if (error.code === 'auth/email-already-exists') {
        const user = await admin.auth().getUserByEmail(adminEmail);
        adminUid = user.uid;
        console.log(`Admin user ${adminEmail} already exists.`);
    } else {
        console.error("Error creating admin user:", error);
        return;
    }
  }

  // 2. Create a sample door
  const doorId = "G1";
  const doorRef = db.collection("doors").doc(doorId);
  const doorDoc = await doorRef.get();

  if (!doorDoc.exists) {
    await doorRef.set({
      name: "Main Entrance",
      location: "Ground Floor",
    });
    console.log(`Successfully created door: ${doorId}`);
  } else {
    console.log(`Door ${doorId} already exists.`);
  }

  console.log("Database seed complete!");
}

seed().catch(console.error);
