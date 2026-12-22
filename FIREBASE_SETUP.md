# Firebase prototype setup

1. In Firebase Console, enable **Authentication > Sign-in method > Anonymous**.
2. Confirm Realtime Database is created at:
   `https://ota-app-cbdc2-default-rtdb.firebaseio.com`
3. Deploy the database rules:

   ```sh
   npx firebase-tools login
   npx firebase-tools use ota-app-cbdc2
   npx firebase-tools deploy --only database
   ```

4. In the GitHub repository settings, enable **Pages > GitHub Actions**.
5. Add the `NEXT_PUBLIC_FIREBASE_*` values from `.env.example` as repository variables.

## Daily S1 dispatch

The S1 dispatch is a Firebase scheduled function in `functions/src/index.ts`. It is
configured for 08:55 every day in `Asia/Hong_Kong`, uses the same allocation rules as the
app, and only claims tasks created before the 08:55 cutoff. Later tasks stay pending for
manual Direct Assign. Database transactions prevent repeat triggers from assigning a task
twice, and the function retries transient failures.

To deploy it:

1. Switch the Firebase project `ota-app-cbdc2` to the Blaze plan in Firebase Console.
   Scheduled Functions create a Cloud Scheduler job and require billing to be enabled.
2. From this repository, log in and select the Firebase project:

   ```sh
   npx firebase-tools login
   npx firebase-tools use ota-app-cbdc2
   ```

3. Install the function dependencies and deploy:

   ```sh
   npm ci --prefix functions
   npx firebase-tools deploy --only functions:dispatchS1Tasks
   ```

4. In Firebase Console, open **Functions** and confirm `dispatchS1Tasks` is deployed in
   `asia-east2`. Open **Google Cloud Console > Cloud Scheduler** to confirm its schedule
   is 08:55 in `Asia/Hong_Kong`. Check **Functions > Logs** after 08:55 for the eligible,
   dispatched, and available assistant counts.

The repository's GitHub Actions workflow is now manual-only for recovery. The app's
**Retry Auto Batch** button also retries only tasks created before the cutoff. Cloud
Scheduler has minute-level scheduling, but Google Cloud does not promise zero-second
startup latency; check the execution logs for the actual start time.

The prototype uses anonymous Firebase users. The Realtime Database rules require
an authenticated user, but currently allow authenticated prototype users to read
and write all data. Replace these rules with role-based rules before using real
patient or staff information.
