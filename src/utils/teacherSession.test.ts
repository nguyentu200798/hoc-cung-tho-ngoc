import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateTeacherPasswordInput,
  validateTeacherSetupPasswordInput,
} from './teacherSession';

test('validateTeacherPasswordInput rejects empty/whitespace passwords and allows non-empty input', () => {
  assert.ok(validateTeacherPasswordInput(''));
  assert.ok(validateTeacherPasswordInput('   '));
  assert.equal(validateTeacherPasswordInput('1234'), null);
  assert.equal(validateTeacherPasswordInput('teacher-demo-pass'), null);
});

test('validateTeacherSetupPasswordInput enforces minimum length and matching confirmation', () => {
  assert.ok(validateTeacherSetupPasswordInput('', ''));
  assert.ok(validateTeacherSetupPasswordInput('123', '123'));
  assert.ok(validateTeacherSetupPasswordInput('1234', '5678'));
  assert.equal(validateTeacherSetupPasswordInput('1234', '1234'), null);
  assert.equal(validateTeacherSetupPasswordInput('  1234  ', '1234'), null);
});
