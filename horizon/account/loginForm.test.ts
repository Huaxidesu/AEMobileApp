import { strict as assert } from 'node:assert';
import { loginAction } from './loginForm';

const fields = {
  host: ' example.test ', port: '44444', tls: true,
  name: 'Player', pass: ' pass ', recoverCode: ' code ', newPass: ' new ',
};

for (const mode of ['login', 'register'] as const) {
  assert.deepEqual(loginAction(mode, fields), {
    mode, args: ['example.test', 44444, mode, 'Player', ' pass ', true],
  });
  assert.ok('error' in loginAction(mode, { ...fields, pass: '' }));
  assert.ok('error' in loginAction(mode, { ...fields, name: ' ' }));
}

assert.deepEqual(loginAction('reset', { ...fields, tls: false, name: '', pass: '' }), {
  mode: 'reset', args: ['example.test', 44444, 'code', ' new ', false],
});
assert.ok('error' in loginAction('reset', { ...fields, recoverCode: ' ' }));
assert.ok('error' in loginAction('reset', { ...fields, newPass: '' }));
assert.deepEqual(loginAction('pin', { ...fields, host: '::1', port: '65535', name: '', pass: '' }), {
  mode: 'pin', host: '::1', port: 65535,
});

for (const mode of ['login', 'register', 'reset', 'pin'] as const) {
  assert.ok('error' in loginAction(mode, { ...fields, host: ' ' }));
  for (const port of ['', '0', '-1', '44444x', '1.1', '65536']) {
    assert.ok('error' in loginAction(mode, { ...fields, port }), mode + ' 不应接受端口 ' + port);
  }
}

console.log('登录表单：登录、注册、恢复、指纹重置与地址校验通过');
