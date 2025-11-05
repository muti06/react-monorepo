import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import * as xlsx from "xlsx";

admin.initializeApp();
const db = getFirestore();
const storage = admin.storage();

export const scan = functions.region("europe-west3").https.onCall(async (data, context) => {
  if (!context.app) {
    throw new functions.https.HttpsError("failed-precondition", "The function must be called from an App Check verified app.");
  }
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "The function must be called by an authenticated user.");
  }

  const { doorId } = data;
  const employeeId = context.auth.uid;
  const now = Timestamp.now();

  // Rate limiting
  const scanLogsRef = db.collection("scanLimiter").doc(employeeId);
  const scanLogsDoc = await scanLogsRef.get();
  if (scanLogsDoc.exists) {
      const recentScans = scanLogsDoc.data()?.scans.filter((ts: Timestamp) => now.seconds - ts.seconds < 10);
      if (recentScans.length >= 3) {
          throw new functions.https.HttpsError("resource-exhausted", "Too many scans. Please try again in 10 seconds.");
      }
      await scanLogsRef.update({ scans: [...recentScans, now] });
  } else {
      await scanLogsRef.set({ scans: [now] });
  }

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Istanbul" });

  try {
    const employeeDoc = await db.collection("employees").doc(employeeId).get();
    if (!employeeDoc.exists || employeeDoc.data()?.status !== "active") {
      throw new functions.https.HttpsError("permission-denied", "Employee is not active.");
    }

    const timeEntriesRef = db.collection("timeEntries");
    const existingEntryQuery = await timeEntriesRef.where("employeeId", "==", employeeId).where("date", "==", today).where("checkOutAt", "==", null).limit(1).get();

    let action: 'checkin' | 'checkout';

    if (existingEntryQuery.empty) {
      await timeEntriesRef.add({ employeeId, doorId, date: today, checkInAt: now, checkOutAt: null, source: "qr" });
      action = 'checkin';
    } else {
      const entryToUpdate = existingEntryQuery.docs[0];
      await entryToUpdate.ref.update({ checkOutAt: now });
      action = 'checkout';
    }

    await db.collection("accessLogs").add({ employeeId, doorId, ts: now, result: "ALLOW", reason: `Scan successful: ${action}` });
    return { ok: true, action };
  } catch (error) {
    console.error("Scan function error:", error);
    await db.collection("accessLogs").add({ employeeId, doorId, ts: now, result: "DENY", reason: (error as Error).message });
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError("internal", "An unexpected error occurred.");
  }
});

export const inviteEmployee = functions.region("europe-west3").https.onCall(async (data, context) => {
  if (context.auth?.token.role !== "admin") {
    throw new functions.https.HttpsError("permission-denied", "Must be an admin to invite employees.");
  }
  const { email, firstName, lastName, role, password } = data;
  try {
    const userRecord = await admin.auth().createUser({ email, password, displayName: `${firstName} ${lastName}` });
    await admin.auth().setCustomUserClaims(userRecord.uid, { role });
    await db.collection("employees").doc(userRecord.uid).set({
      firstName,
      lastName,
      email,
      role,
      status: "active",
      createdAt: Timestamp.now(),
    });

    return { ok: true, message: `Employee ${email} created successfully.` };
  } catch (error) {
    console.error("Error inviting employee:", error);
    throw new functions.https.HttpsError("internal", "Failed to invite employee.");
  }
});

export const setAdminClaim = functions.region("europe-west3").https.onCall(async (data, context) => {
    if (context.auth?.token.role !== "admin") {
        throw new functions.https.HttpsError("permission-denied", "Only admins can set admin claims.");
    }
    const { uid } = data;
    try {
        await admin.auth().setCustomUserClaims(uid, { role: 'admin' });
        await db.collection("employees").doc(uid).update({ role: 'admin' });
        return { message: `Successfully made ${uid} an admin.` };
    } catch (error) {
        console.error("Error setting admin claim:", error);
        throw new functions.https.HttpsError("internal", "Failed to set admin claim.");
    }
});

export const exportMonthlyExcel = functions.region("europe-west3").https.onCall(async (data, context) => {
    if (context.auth?.token.role !== "admin") {
        throw new functions.https.HttpsError("permission-denied", "Must be an admin to export data.");
    }
    const { month, employeeId, mode } = data; // month in YYYY-MM format

    try {
        const timeEntriesRef = db.collection("timeEntries");
        let query = timeEntriesRef.where("date", ">=", `${month}-01`).where("date", "<=", `${month}-31`);
        if (mode === 'single' && employeeId) {
            query = query.where("employeeId", "==", employeeId);
        }

        const snapshot = await query.get();
        const entries = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

        const employeesSnapshot = await db.collection("employees").get();
        const employees = employeesSnapshot.docs.reduce((acc, doc) => {
            acc[doc.id] = doc.data();
            return acc;
        }, {} as { [key: string]: any });

        const wb = xlsx.utils.book_new();

        if (mode === 'single') {
            const employee = employees[employeeId];
            const sheetName = `${employee.firstName}_${employee.lastName}`.substring(0, 31);
            const ws = generateSheetForEmployee(entries, employeeId);
            xlsx.utils.book_append_sheet(wb, ws, sheetName);
        } else {
            Object.keys(employees).forEach(empId => {
                const employeeEntries = entries.filter(e => e.employeeId === empId);
                if (employeeEntries.length > 0) {
                    const employee = employees[empId];
                    const sheetName = `${employee.firstName}_${employee.lastName}`.substring(0, 31);
                    const ws = generateSheetForEmployee(employeeEntries, empId);
                    xlsx.utils.book_append_sheet(wb, ws, sheetName);
                }
            });
        }

        const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
        const fileName = `attendance_${month}_${Date.now()}.xlsx`;
        const file = storage.bucket().file(fileName);

        await file.save(buffer, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const [downloadUrl] = await file.getSignedUrl({ action: 'read', expires: '03-09-2491' });

        return { ok: true, downloadUrl };
    } catch (error) {
        console.error("Error exporting Excel:", error);
        throw new functions.https.HttpsError("internal", "Failed to export Excel file.");
    }
});

function generateSheetForEmployee(entries: any[], employeeId: string) {
    const dataForSheet = entries.map(entry => {
        const checkIn = (entry.checkInAt as Timestamp)?.toDate();
        const checkOut = (entry.checkOutAt as Timestamp)?.toDate();
        let totalHours = "N/A";
        if (checkIn && checkOut) {
            const diffMs = checkOut.getTime() - checkIn.getTime();
            const hours = Math.floor(diffMs / 3600000);
            const minutes = Math.floor((diffMs % 3600000) / 60000);
            totalHours = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
        }
        return {
            Date: entry.date,
            "Check-in Time": checkIn?.toLocaleTimeString('tr-TR') || "N/A",
            "Check-out Time": checkOut?.toLocaleTimeString('tr-TR') || "N/A",
            "Total Hours (HH:MM)": totalHours,
        };
    });
    return xlsx.utils.json_to_sheet(dataForSheet);
}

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
        batch.update(docRef, { checkOutAt: Timestamp.now() });
    });

    await batch.commit();
    console.log(`Auto-closed ${openEntriesQuery.size} open entries for ${today}.`);
    return null;
});
