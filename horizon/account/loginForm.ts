export type LoginMode = 'login' | 'register' | 'reset' | 'pin';

interface Fields {
  host: string;
  port: string;
  tls: boolean;
  name: string;
  pass: string;
  recoverCode: string;
  newPass: string;
}

export function loginAction(mode: LoginMode, fields: Fields) {
  const host = fields.host.trim();
  const port = Number(fields.port);
  if (!host || !fields.port.trim()) return { error: '需先填写后端地址与端口' };
  if (!/^\d+$/.test(fields.port.trim()) || port < 1 || port > 65535) {
    return { error: '端口应为 1 到 65535 之间的整数' };
  }
  if (mode === 'pin') return { mode, host, port } as const;

  const { name, pass, newPass, tls } = fields;
  if (mode === 'reset') {
    const code = fields.recoverCode.trim();
    if (!code || !newPass) return { error: '需填写后端地址、恢复码与新密码' };
    return { mode, args: [host, port, code, newPass, tls] } as const;
  }
  if (!name.trim() || !pass) return { error: '需填写账号与密码' };
  return { mode, args: [host, port, mode, name, pass, tls] } as const;
}
