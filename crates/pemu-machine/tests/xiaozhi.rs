// The optional input is the public merged image. No ELF, extracted code or user data is shipped.
#![cfg(feature = "bundled-rom")]

use pemu_core::{
    input::{ButtonId, EnvChange, InputEvent, WifiAp},
    time::VTime,
};
use pemu_hle::image_symbols::ModuleCheck;
use pemu_loader::{bundle::FlashImage, efuse_image::EfuseImage};
use pemu_machine::{
    Machine,
    config::{Assets, MachineConfig, TimingProfileId},
    machine::At,
    run::RunLimits,
    stops::StopReason,
};
use pemu_radio::lan::bridge;
use pemu_radio::wifi::driver::{DriverState, WifiState};

#[test]
#[ignore = "set PASSPORTSIM_XIAOZHI_BIN to play 72 revision 8159"]
fn xiaozhi_recovers_both_radios_and_provisions_over_virtual_softap() {
    check_boot(TimingProfileId::Fast, false);
}

#[test]
#[ignore = "set PASSPORTSIM_XIAOZHI_BIN to play 72 revision 8159"]
fn device_timing_reaches_the_tls_client_hello_without_host_network() {
    check_boot(TimingProfileId::Device, true);
}

#[allow(
    clippy::disallowed_methods,
    reason = "integration test reads optional external firmware and serial fixtures"
)]
fn check_boot(profile: TimingProfileId, cloud: bool) {
    let path = std::env::var_os("PASSPORTSIM_XIAOZHI_BIN").expect("set PASSPORTSIM_XIAOZHI_BIN");
    let data = std::fs::read(path).unwrap();
    assert_eq!(
        pemu_loader::hex(&pemu_loader::sha256(&data)),
        "bf7418b79dab9c7f6c4fb7c0340cbffd3d85afcf29156ca682e023de2f02cfdf"
    );
    let flash = FlashImage::from_merged(&data).unwrap();
    let assets = Assets::with_bundled_rom(flash, None, None, EfuseImage::synth(0)).unwrap();
    let recovered = assets.recovered_symbols().unwrap();
    for module in pemu_radio::modules() {
        assert_eq!(
            recovered.check(&module.image_symbols()),
            ModuleCheck::Bind,
            "{}",
            module.name()
        );
    }

    let mut machine = Machine::new(
        MachineConfig {
            profile,
            ..Default::default()
        },
        assets,
    )
    .unwrap();
    if cloud {
        machine
            .input(
                At::Vt(VTime::from_ms(9400)),
                InputEvent::Env(EnvChange::WifiBridge {
                    attached: true,
                    routes: vec![bridge::UPLINK],
                }),
            )
            .unwrap();
    }
    let offset = if cloud { 3500 } else { 0 };
    for (ms, down) in [(7500 + offset, true), (7650 + offset, false)] {
        machine
            .input(
                At::Vt(VTime::from_ms(ms)),
                InputEvent::Button {
                    id: ButtonId::Ok,
                    down,
                },
            )
            .unwrap();
    }
    let lab = WifiAp {
        ssid: "PassportSim-Lab".into(),
        bssid: [2, 0, 0, 0x72, 0, 1],
        channel: 1,
        authmode: 0,
        rssi: -43,
        psk: vec![],
    };
    machine
        .input(
            At::Vt(VTime::from_ms(9500 + offset)),
            InputEvent::Env(EnvChange::WifiAps(vec![lab])),
        )
        .unwrap();
    // Check actual radio events before XiaoZhi stops BLE to reclaim memory.
    machine.run(RunLimits {
        until: Some(VTime::from_ms(3500)),
        max_insns: None,
        stops: Default::default(),
    });
    let board = machine.board();
    assert!(board.lcd.display_on() && board.lcd.powered() && !board.lcd.sleeping());
    assert!(board.lcd.pixels_written() >= 240 * 320);
    assert!(!board.backlight.brightness().is_off());
    let radio = pemu_radio::ble::vhci::BleState::decode(machine.radio_module_state("ble").unwrap())
        .unwrap();
    assert!(radio.air.adv_events >= 2);
    assert!(
        radio
            .air
            .adv_timer_us
            .is_some_and(|t| t > machine.now().as_us())
    );
    let out = machine.run(RunLimits {
        until: Some(VTime::from_ms(13000 + offset)),
        max_insns: None,
        stops: Default::default(),
    });
    assert!(matches!(out.reason, StopReason::Until), "{:?}", out.reason);
    let wifi = WifiState::decode(machine.radio_module_state("wifi").unwrap()).unwrap();
    assert_eq!(wifi.state, DriverState::Connected);
    assert!(wifi.sta_ip_us > 0);
    let mut buf = vec![0; 65536];
    let n = machine
        .io()
        .serial_ring(Default::default())
        .read(0, &mut buf)
        .n;
    let log = String::from_utf8_lossy(&buf[..n]);
    let observed = milestones(&log);
    for name in BOOT_CHECKS {
        assert!(observed.iter().any(|e| e.0 == *name), "missing {name}");
    }
    assert!(log.contains("首次有效 SOC: 100%, VCELL=4200 mV"));
    assert!(machine.board().gauge.profile_matches_bsp());
    assert!(log.contains("DHCP server started"));
    assert!(log.contains("sta ip: 10.23.0.100"));

    if !cloud {
        return;
    }
    if let Some(path) = std::env::var_os("PASSPORTSIM_XIAOZHI_REFERENCE") {
        let baseline = std::fs::read(path).expect("read reference serial log");
        compare_startup(&String::from_utf8_lossy(&baseline), &log);
    }
    // Acknowledge the guest SYN in memory. No external server or account is involved.
    let mut cursor = 0;
    let mut seq = 0;
    let mut hello = Vec::new();
    for ms in (16600..=21500).step_by(100) {
        let out = machine.run(RunLimits {
            until: Some(VTime::from_ms(ms)),
            max_insns: None,
            stops: Default::default(),
        });
        assert!(matches!(out.reason, StopReason::Until), "{:?}", out.reason);
        let st = WifiState::decode(machine.radio_module_state("wifi").unwrap()).unwrap();
        let (packets, next) = st.lan.bridge.since(cursor);
        cursor = next;
        for packet in packets {
            let (kind, stream, body) = bridge::decode(&packet).unwrap();
            match kind {
                bridge::kind::DATAGRAM if body.get(16..18) == Some(&[0, 53]) => {
                    // Return an A record locally. Other datagrams never leave the test.
                    let mut reply = body.to_vec();
                    assert!(reply.len() > 34);
                    reply[20..22].copy_from_slice(&[0x81, 0x80]);
                    if reply.ends_with(&[0, 1, 0, 1]) {
                        reply[24..26].copy_from_slice(&[0, 1]);
                        reply.extend_from_slice(&[
                            0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 30, 0, 4, 203, 0, 113, 7,
                        ]);
                    }
                    machine
                        .input(
                            At::Now,
                            InputEvent::NetFrame {
                                seq,
                                data: bridge::encode(bridge::kind::DATAGRAM, 0, &reply),
                            },
                        )
                        .unwrap();
                    seq += 1;
                }
                bridge::kind::CONNECT => {
                    assert_eq!(
                        bridge::parse_connect(body),
                        Some((bridge::STREAM_TCP, 443, "203.0.113.7".into()))
                    );
                    machine
                        .input(
                            At::Now,
                            InputEvent::NetFrame {
                                seq,
                                data: bridge::continue_(stream, 64),
                            },
                        )
                        .unwrap();
                    seq += 1;
                }
                bridge::kind::DATA => hello.extend_from_slice(body),
                _ => {}
            }
        }
        if hello.len() >= 5
            && hello.len() >= 5 + usize::from(u16::from_be_bytes([hello[3], hello[4]]))
        {
            break;
        }
    }
    assert!(
        hello.starts_with(&[22, 3]) && hello.get(5) == Some(&1),
        "expected TLS ClientHello"
    );
    let host = b"api.tenclass.net";
    assert!(hello.windows(host.len()).any(|w| w == host));
}

// A strict comparison of selected events up to the first lease. The logs stay
// local. Print only event names and device clock deltas, never identifiers,
// network details, activation codes or arbitrary text from a device.
fn milestones(log: &str) -> Vec<(&'static str, i64)> {
    let mut events = Vec::new();
    for line in log.lines() {
        let Some((_, rest)) = line.split_once(" (") else {
            continue;
        };
        let Some((time, message)) = rest.split_once(") ") else {
            continue;
        };
        let Ok(ms) = time.trim().parse::<i64>() else {
            continue;
        };
        let tag = if message.starts_with("app_init: App version:") {
            assert!(
                message.split_whitespace().nth(3) == Some("2.1.0-xiaozhi.51"),
                "different firmware"
            );
            "app"
        } else if message.starts_with("adc_button: Calibration Success") {
            "keys"
        } else if message.contains("10-display+lvgl") {
            "display-init"
        } else if message.starts_with("ble_config: standard advertising as ") {
            "advertise"
        } else if message.contains("CW2017 VERSION=0x0F") {
            "cw2017"
        } else if message.contains("profile '4.2v_520mah'") {
            "cell-profile"
        } else if message.contains("首次有效 SOC:") {
            "soc"
        } else if message.contains("每 500ms 直接读取 CW2017 SOC") {
            "poll"
        } else if message.starts_with("BLE_INIT: BT controller compile version") {
            "ble"
        } else if message.starts_with("I2S_IF: STD: ") && message.contains("sample_rate_hz:") {
            let rate = message
                .split_once("sample_rate_hz: ")
                .unwrap()
                .1
                .split(',')
                .next();
            match (message.contains("RX,"), rate) {
                (true, Some("16000")) => "rx16",
                (false, Some("16000")) => "tx16",
                (true, Some("24000")) => "rx24",
                (false, Some("24000")) => "tx24",
                _ => panic!("unexpected audio format"),
            }
        } else if message.starts_with("Adev_Codec: Open codec device OK") {
            "codec"
        } else if message.contains("i2s_channel_disable(") {
            "i2s-disable-warning"
        } else if message.starts_with("esp_netif_lwip: DHCP server started") {
            "ap"
        } else if message.starts_with("esp_netif_handlers: sta ip:") {
            events.push(("lease", ms));
            break;
        } else {
            continue;
        };
        events.push((tag, ms));
    }
    events
}

const BOOT_CHECKS: &[&str] = &[
    "app",
    "keys",
    "display-init",
    "ble",
    "advertise",
    "cw2017",
    "cell-profile",
    "soc",
    "poll",
    "rx16",
    "tx16",
    "rx24",
    "tx24",
    "codec",
    "ap",
    "lease",
];

fn compare_startup(reference: &str, simulated: &str) {
    let real = milestones(reference);
    let model = milestones(simulated);
    for &name in BOOT_CHECKS {
        assert!(real.iter().any(|e| e.0 == name), "reference missing {name}");
        assert!(
            model.iter().any(|e| e.0 == name),
            "simulation missing {name}"
        );
    }
    assert_eq!(
        real.iter().map(|e| e.0).collect::<Vec<_>>(),
        model.iter().map(|e| e.0).collect::<Vec<_>>(),
        "startup events differ"
    );
    for ((tag, a), (_, b)) in real.iter().zip(&model) {
        println!(
            "{tag}: reference {a} ms, simulated {b} ms, delta {:+} ms",
            b.saturating_sub(*a)
        );
    }
    assert_eq!(
        real, model,
        "timestamps differ, including operator input time"
    );
}

#[test]
fn a_partial_or_different_reference_cannot_pass() {
    let sample = "I (1) BLE_INIT: BT controller compile version [example]\nI (2) esp_netif_handlers: sta ip: 10.23.0.100";
    assert_eq!(milestones(sample), [("ble", 1), ("lease", 2)]);
    assert!(std::panic::catch_unwind(|| compare_startup(sample, sample)).is_err());
    assert_ne!(
        milestones(sample),
        milestones(&sample.replace("(2)", "(3)"))
    );
}
