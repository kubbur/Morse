import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupCommand } from '../website/scripts/backup.mjs';

export { snapshot, restore } from '../website/scripts/backup.mjs';
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) await backupCommand();
