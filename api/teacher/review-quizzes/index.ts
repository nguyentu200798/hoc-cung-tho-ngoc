import { handleTeacherCreateQuizWeb } from '../../../src/server/reviewQuizWebRoutes.js';

export function POST(request: Request): Promise<Response> {
  return handleTeacherCreateQuizWeb(request);
}
