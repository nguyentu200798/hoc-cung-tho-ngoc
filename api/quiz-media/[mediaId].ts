import { handleQuizMediaGetWeb } from '../../src/server/reviewQuizWebRoutes.js';

export function GET(request: Request): Promise<Response> {
  return handleQuizMediaGetWeb(request);
}
