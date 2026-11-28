import { runEstimate, TARGET } from './run';
import type { EstimateRequest, EstimateResult } from './types';

export type EstimateMessage =
  | { type: 'progress'; n: number; attempts: number; target: number }
  | { type: 'result'; result: EstimateResult };

self.addEventListener('message', (event: MessageEvent<EstimateRequest>) => {
  const request = event.data;
  const target = TARGET[request.budget];
  const result = runEstimate(request, (n, attempts) => {
    const message: EstimateMessage = { type: 'progress', n, attempts, target };
    self.postMessage(message);
  });
  const message: EstimateMessage = { type: 'result', result };
  self.postMessage(message);
});
