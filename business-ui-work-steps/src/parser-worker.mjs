import { parentPort, workerData } from 'node:worker_threads';
import { parseWorkbook } from './parser.mjs';
import { PublicError } from './shared.mjs';
try {
  parentPort.postMessage({ result: parseWorkbook(workerData) });
} catch (error) {
  parentPort.postMessage({ code: error instanceof PublicError ? error.code : 'invalid-workbook' });
}
