use serde_json::Value;
use std::{
    collections::HashSet,
    net::{Ipv4Addr, SocketAddr, UdpSocket},
};

pub(super) fn local_source() -> Option<Ipv4Addr> {
    // Ask the OS to select a source address without sending a datagram.
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("1.1.1.1:80").ok()?;
    match socket.local_addr().ok()? {
        SocketAddr::V4(addr) => Some(*addr.ip()),
        SocketAddr::V6(_) => None,
    }
}

pub(super) fn candidates(
    source: Option<Ipv4Addr>,
    interfaces: impl IntoIterator<Item = Ipv4Addr>,
    status: &Value,
) -> Vec<Ipv4Addr> {
    let tailscale: Vec<Ipv4Addr> = status["Self"]["TailscaleIPs"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|ip| ip.as_str()?.parse().ok())
        .collect();
    let mut seen = HashSet::new();
    source
        .into_iter()
        .chain(interfaces.into_iter().filter(|ip| !tailscale.contains(ip)))
        .chain(tailscale.iter().copied())
        .filter(|ip| {
            // Exclude 0/8, multicast and reserved space (including broadcast).
            matches!(ip.octets()[0], 1..=223)
                && !ip.is_loopback()
                && !ip.is_link_local()
                && seen.insert(*ip)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn filters_unusable_addresses_across_all_sources() {
        let status = json!({"Self":{"TailscaleIPs":[
            "127.0.0.2", "169.254.1.1", "224.0.0.1", "255.255.255.255",
            "fd00::1", "invalid", "100.64.0.5", "100.64.0.5"
        ]}});
        let addresses = candidates(
            Some(Ipv4Addr::UNSPECIFIED),
            [Ipv4Addr::LOCALHOST, Ipv4Addr::new(239, 1, 1, 1)],
            &status,
        );
        assert_eq!(addresses, [Ipv4Addr::new(100, 64, 0, 5)]);
    }
}
