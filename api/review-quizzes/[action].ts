import { handleStudentQuizActionWeb } from '../../src/server/reviewQuizWebRoutes.js';

export function POST(request: Request): Promise<Response> {
  return handleStudentQuizActionWeb(request);
}
