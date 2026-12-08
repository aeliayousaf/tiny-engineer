#!/usr/bin/env node
/** Print due reminders as JSON (marks them notified). Used by global-ptt. */
import { claimDueReminders } from "./world-tools.mjs";

const due = claimDueReminders();
process.stdout.write(JSON.stringify(due));
