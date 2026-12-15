//! An opt-in virtual client for the AI Passport setup page. All traffic stays on
//! interface 1 inside the guest. Only the fixed open lab network can be submitted.
//! The AP's replies supply the TCP sequence numbers, so a snapshot can resume
//! without any host socket, timer or unjournaled client state.
use smoltcp::phy::ChecksumCapabilities;
use smoltcp::wire::{
    ArpOperation, ArpPacket, ArpRepr, EthernetAddress, EthernetFrame, EthernetProtocol,
    EthernetRepr, IpAddress, IpProtocol, Ipv4Address, Ipv4Packet, Ipv4Repr, TcpControl, TcpPacket,
    TcpRepr, TcpSeqNumber,
};

use super::ap::ScriptedAp;

const PHONE: EthernetAddress = EthernetAddress([2, 0, 0, 0x72, 0, 2]);
const CLIENT: Ipv4Address = Ipv4Address::new(192, 168, 4, 2);
const PORTAL: Ipv4Address = Ipv4Address::new(192, 168, 4, 1);
const PORT: u16 = 48720;
const ISN: u32 = 720000;

pub fn selected(ap: &ScriptedAp) -> bool {
    ap.ssid == "PassportSim-Lab"
        && ap.bssid == [2, 0, 0, 0x72, 0, 1]
        && ap.authmode == 0
        && ap.psk.is_empty()
}

fn ethernet(dst: EthernetAddress, ethertype: EthernetProtocol, payload: &[u8]) -> Vec<u8> {
    let repr = EthernetRepr {
        src_addr: PHONE,
        dst_addr: dst,
        ethertype,
    };
    let mut frame = vec![0; repr.buffer_len() + payload.len()];
    let mut eth = EthernetFrame::new_unchecked(&mut frame[..]);
    repr.emit(&mut eth);
    eth.payload_mut().copy_from_slice(payload);
    frame
}

fn arp(dst: EthernetAddress, operation: ArpOperation) -> Vec<u8> {
    let repr = ArpRepr::EthernetIpv4 {
        operation,
        source_hardware_addr: PHONE,
        source_protocol_addr: CLIENT,
        target_hardware_addr: dst,
        target_protocol_addr: PORTAL,
    };
    let mut body = vec![0; repr.buffer_len()];
    repr.emit(&mut ArpPacket::new_unchecked(&mut body[..]));
    ethernet(dst, EthernetProtocol::Arp, &body)
}

pub fn discover() -> Vec<u8> {
    arp(EthernetAddress::BROADCAST, ArpOperation::Request)
}

fn segment(
    dst: EthernetAddress,
    control: TcpControl,
    seq: u32,
    ack: Option<u32>,
    payload: &[u8],
) -> Vec<u8> {
    let tcp = TcpRepr {
        src_port: PORT,
        dst_port: 80,
        control,
        seq_number: TcpSeqNumber(seq as i32),
        ack_number: ack.map(|a| TcpSeqNumber(a as i32)),
        window_len: 4096,
        window_scale: None,
        max_seg_size: (control == TcpControl::Syn).then_some(1200),
        sack_permitted: false,
        sack_ranges: [None; 3],
        timestamp: None,
        payload,
    };
    let ip = Ipv4Repr {
        src_addr: CLIENT,
        dst_addr: PORTAL,
        next_header: IpProtocol::Tcp,
        payload_len: tcp.buffer_len(),
        hop_limit: 64,
    };
    let mut buf = vec![0; ip.buffer_len() + ip.payload_len];
    let mut packet = Ipv4Packet::new_unchecked(&mut buf[..]);
    let caps = ChecksumCapabilities::default();
    ip.emit(&mut packet, &caps);
    tcp.emit(
        &mut TcpPacket::new_unchecked(packet.payload_mut()),
        &IpAddress::Ipv4(CLIENT),
        &IpAddress::Ipv4(PORTAL),
        &caps,
    );
    ethernet(dst, EthernetProtocol::Ipv4, &buf)
}

pub fn reply(frame: &[u8]) -> Option<Vec<u8>> {
    let eth = EthernetFrame::new_checked(frame).ok()?;
    let peer = eth.src_addr();
    if eth.ethertype() == EthernetProtocol::Arp {
        let packet = ArpPacket::new_checked(eth.payload()).ok()?;
        let ArpRepr::EthernetIpv4 {
            operation,
            source_protocol_addr: PORTAL,
            target_protocol_addr: CLIENT,
            ..
        } = ArpRepr::parse(&packet).ok()?
        else {
            return None;
        };
        return match operation {
            ArpOperation::Request => Some(arp(peer, ArpOperation::Reply)),
            ArpOperation::Reply if eth.dst_addr() == PHONE => {
                Some(segment(peer, TcpControl::Syn, ISN, None, &[]))
            }
            _ => None,
        };
    }
    if eth.ethertype() != EthernetProtocol::Ipv4 || eth.dst_addr() != PHONE {
        return None;
    }
    let ip = Ipv4Packet::new_checked(eth.payload()).ok()?;
    if ip.src_addr() != PORTAL || ip.dst_addr() != CLIENT || ip.next_header() != IpProtocol::Tcp {
        return None;
    }
    let tcp = TcpPacket::new_checked(ip.payload()).ok()?;
    if tcp.src_port() != 80 || tcp.dst_port() != PORT || tcp.rst() || !tcp.ack() {
        return None;
    }
    let seq = tcp.ack_number().0 as u32;
    let ack = (tcp.seq_number().0 as u32)
        .wrapping_add(tcp.payload().len() as u32 + u32::from(tcp.syn()) + u32::from(tcp.fin()));
    if tcp.syn() && seq == ISN + 1 {
        let body = r#"{"ssid":"PassportSim-Lab","password":""}"#;
        let request = format!(
            "POST /wifi HTTP/1.1\r\nHost: 192.168.4.1\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        return Some(segment(
            peer,
            TcpControl::Psh,
            seq,
            Some(ack),
            request.as_bytes(),
        ));
    }
    if tcp.fin() || !tcp.payload().is_empty() {
        let control = if tcp.fin() {
            TcpControl::Fin
        } else {
            TcpControl::None
        };
        return Some(segment(peer, control, seq, Some(ack), &[]));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_setup_client_only_joins_the_explicit_open_lab() {
        let mut ap = ScriptedAp {
            ssid: "PassportSim-Lab".into(),
            bssid: [2, 0, 0, 0x72, 0, 1],
            channel: 1,
            authmode: 0,
            rssi: -43,
            psk: vec![],
        };
        assert!(selected(&ap));
        for bit in 0..48 {
            ap.bssid[bit / 8] ^= 1 << (bit % 8);
            assert!(!selected(&ap));
            ap.bssid[bit / 8] ^= 1 << (bit % 8);
        }
        for auth in 0..=u8::MAX {
            ap.authmode = auth;
            assert_eq!(selected(&ap), auth == 0);
        }
        ap.authmode = 0;
        for len in 1..=64 {
            ap.psk = vec![42; len];
            assert!(!selected(&ap));
        }
        ap.psk.clear();
        for end in 0..ap.ssid.len() {
            let mut shorter = ap.clone();
            shorter.ssid.truncate(end);
            assert!(!selected(&shorter));
        }
    }

    #[test]
    fn only_an_arp_reply_from_the_portal_starts_tcp() {
        let peer = EthernetAddress([2, 0, 0, 0, 0, 1]);
        let mut frame = discover();
        assert!(reply(&frame).is_none());
        let mut eth = EthernetFrame::new_unchecked(&mut frame[..]);
        eth.set_src_addr(peer);
        eth.set_dst_addr(PHONE);
        let mut arp = ArpPacket::new_unchecked(eth.payload_mut());
        arp.set_operation(ArpOperation::Reply);
        arp.set_source_hardware_addr(peer.as_bytes());
        arp.set_target_hardware_addr(PHONE.as_bytes());
        arp.set_target_protocol_addr(&CLIENT.octets());
        arp.set_source_protocol_addr(&[192, 168, 4, 3]);
        assert!(reply(&frame).is_none());
        let mut eth = EthernetFrame::new_unchecked(&mut frame[..]);
        ArpPacket::new_unchecked(eth.payload_mut()).set_source_protocol_addr(&PORTAL.octets());
        for len in 0..frame.len() {
            assert!(reply(&frame[..len]).is_none());
        }
        assert_eq!(
            reply(&frame).unwrap(),
            segment(peer, TcpControl::Syn, ISN, None, &[])
        );
    }
}
