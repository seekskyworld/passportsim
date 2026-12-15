// Reserved uplink descriptor shared with pemu_radio::lan::bridge::UPLINK.
// Neither number is an OS listener or a port to expose on the gateway.
export const uplink = { port: 65535, host_port: 65534 } as const;
