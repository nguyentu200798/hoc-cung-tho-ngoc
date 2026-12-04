import { handleTeacherSession } from '../../src/server/teacherAuthRoutes.js';

export function GET(request: Request): Promise<Response> {
  return handleTeacherSession(request);
}
