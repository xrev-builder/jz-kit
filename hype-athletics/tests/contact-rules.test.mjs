import test from 'node:test';
import assert from 'node:assert/strict';
import { usPhone, emailOk } from '../server/contact-rules.mjs';
test('contact rules (Jamal, 2026-12-31): real US numbers and email addresses pass, made-up ones do not', () => {
  for (const [v, want] of [['(313) 436-0043', '3134360043'], ['+1 734-721-7400', '7347217400'], ['313.222.2222', '3132222222']]) assert.equal(usPhone(v), want, v);
  for (const v of ['', '1111111111', '2222222222', '0000000000', '1234567890', '0123456789', '9113456789', '3131234567', '3139114567', '313555010', '23135550100', 'abc']) assert.equal(usPhone(v), '', v);
  for (const v of ['a@b.co', 'First.Last+gym@gmail.com', "o'neil@sub.school.edu", 'x_1@my-site.org', 'me@xn--bcher-kva.example', 'ali@icloud.com']) assert.equal(emailOk(v), true, v);
  for (const v of ['', 'a', 'a@b', 'a@b.c', 'a@@b.com', 'a b@c.com', '.a@b.com', 'a..b@c.com', 'a@-b.com', 'a@b..com', 'a@b.123', 'sam@gmail.con', 'sam@gmial.com', 'x@mailinator.com', `${'a'.repeat(120)}@b.com`]) assert.equal(emailOk(v), false, v);
});
