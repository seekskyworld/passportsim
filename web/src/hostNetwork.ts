// Local relay route IDs are not destinations. Only these pinned TLS services
// have a matching DNS entry in pemu-radio. No arbitrary TCP or LAN forwarding.
export const services = {
  xiaozhi: { host: "api.tenclass.net", hostPort: 17443 },
  passport: { host: "ai-passport.folotoy.cn", hostPort: 18443 },
} as const;
export type Service = keyof typeof services;

export function serviceForPort(port: unknown): Service | null {
  return port === services.xiaozhi.hostPort ? "xiaozhi"
    : port === services.passport.hostPort ? "passport" : null;
}
