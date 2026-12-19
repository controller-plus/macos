import net from "node:net";
export function exact(value, required, optional = []) {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || !required.every(k => Object.hasOwn(value, k)) || Object.keys(value).some(k => !required.includes(k) && !optional.includes(k))) throw new Error("invalid_settings");
}
export const validHost = host => typeof host === "string" && host.length <= 253 && (net.isIP(host) !== 0 || /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(host));
export function connectionSettings(value) {
  // The password may be left out: the owner changed only the address and keeps the saved one.
  exact(value, ["host", "port"], ["password"]);
  if (!validHost(value.host) || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535) throw new Error("invalid_settings");
  if (value.password !== undefined && (typeof value.password !== "string" || Buffer.byteLength(value.password) > 1024 || /[\p{C}\p{Zl}\p{Zp}]/u.test(value.password))) throw new Error("invalid_settings");
  return { ...value };
}
