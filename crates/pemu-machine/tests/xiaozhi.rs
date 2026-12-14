// The optional input is the public merged image. No ELF, extracted code or user data is shipped.
#![cfg(feature = "bundled-rom")]

use pemu_core::{
    input::{ButtonId, EnvChange, InputEvent, WifiAp},
    time::VTime,
};
use pemu_hle::image_symbols::ModuleCheck;
use pemu_loader::{bundle::FlashImage, efuse_image::EfuseImage};
use pemu_machine::{Machine, config::Assets, machine::At, run::RunLimits, stops::StopReason};
use pemu_radio::wifi::driver::{DriverState, WifiState};

#[test]
#[ignore = "set PASSPORTSIM_XIAOZHI_BIN to play 72 revision 8159"]
fn xiaozhi_recovers_both_radios_and_provisions_over_virtual_softap() {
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

    let mut machine = Machine::new(Default::default(), assets).unwrap();
    for (ms, down) in [(7500, true), (7650, false)] {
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
            At::Vt(VTime::from_ms(9500)),
            InputEvent::Env(EnvChange::WifiAps(vec![lab])),
        )
        .unwrap();
    let out = machine.run(RunLimits {
        until: Some(VTime::from_ms(13000)),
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
    assert!(log.contains("DHCP server started"));
    assert!(log.contains("sta ip: 10.23.0.100"));
}
