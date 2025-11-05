import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import * as xlsx from "xlsx";

admin.initializeApp();
const db = getFirestore();
const storage = admin.storage();

// ... (scan, inviteEmployee, setAdminClaim, exportMonthlyExcel functions remain the same)

export const nightlyCloseOpenEntries = functions.pubsub.schedule("59 23 * * *").timeZone("Europe/Istanbul").onRun(async (context) => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Istanbul" });
    const timeEntriesRef = db.collection("timeEntries");
    const openEntriesQuery = await timeEntriesRef
        .where("date", "==", today)
        .where("checkOutAt", "==", null)
        .get();

    const batch = db.batch();
    openEntriesQuery.docs.forEach(doc => {
        const docRef = doc.ref;
        batch.update(docRef, { checkOutAt: "auto-closed" }); // Or a specific timestamp
    });

    await batch.commit();
    console.log(`Auto-closed ${openEntriesQuery.size} open entries for ${today}.`);
    return null;
});
