import os from "node:os";

// The address phones on this network use to reach this computer (the QR's host). A virtual
// network (a VM or container bridge, a VPN tunnel) or a link-local address is unreachable from a
// phone, and a phone that cannot reach the address falls back to controller.plus, where the deck,
// trackpad and keyboard are off. So the Wi-Fi or Ethernet address comes first. The networks people
// install to play LAN games over the internet (Hamachi, Radmin VPN, ZeroTier) count as virtual.
const VIRTUAL = /^(bridge|utun|vmnet|vboxnet|docker|podman|lxc|lxd|incus|waydroid|veth|br-|virbr|tailscale|zt|zerotier|ham\d|hamachi|radmin|wg|wireguard|openvpn|nordlynx|proton|tun|tap|llw|awdl|ap\d|anpi|gif|stf|vEthernet|VirtualBox|VMware|Hyper-V)/i;
// The ranges home and office networks use. Hamachi (25.x) and Radmin VPN (26.x) use others.
const HOME = /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./;
export function pickLocalAddress(interfaces) {
  const ranked = [];
  for (const [name, list] of Object.entries(interfaces || {}))
    for (const x of list || []) {
      if (x?.family !== "IPv4" && x?.family !== 4) continue;
      if (x.internal || /^169\.254\./.test(x.address)) continue;
      const cgnat = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(x.address);
      ranked.push({ address: x.address, rank: (VIRTUAL.test(name) ? 4 : 0) + (cgnat ? 2 : HOME.test(x.address) ? 0 : 1) });
    }
  return ranked.sort((a, b) => a.rank - b.rank)[0]?.address || "127.0.0.1";
}
export function localAddress() {
  return pickLocalAddress(os.networkInterfaces());
}
