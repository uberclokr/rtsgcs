"""Mock drones: emit fake MAVLink telemetry on the backend's UDP ports — no SITL required.

Each mock unit sends HEARTBEAT + GLOBAL_POSITION_INT to udp 127.0.0.1:(UDP_BASE_PORT+slot-1),
drifting slowly in a circle so units visibly move. Used as the Slice 0 dev/E2E fixture.

    python mock_drone.py            # 6 drones on 14551..14556
    NUM_DRONES=2 python mock_drone.py
"""

import math
import os
import time

from pymavlink import mavutil

NUM_DRONES = int(os.environ.get("NUM_DRONES", "6"))
UDP_BASE_PORT = int(os.environ.get("UDP_BASE_PORT", "14551"))
BASE_LAT = float(os.environ.get("BASE_LAT", "44.6368"))
BASE_LON = float(os.environ.get("BASE_LON", "-124.0535"))
BASE_MSL_M = float(os.environ.get("BASE_MSL_M", "50.0"))
RATE_HZ = 5.0


def main() -> None:
    conns = []
    for i in range(NUM_DRONES):
        slot = i + 1
        conn = mavutil.mavlink_connection(
            f"udpout:127.0.0.1:{UDP_BASE_PORT + i}", source_system=slot
        )
        conns.append((slot, conn))
    print(f"mock_drone: {NUM_DRONES} units -> udp {UDP_BASE_PORT}..{UDP_BASE_PORT + NUM_DRONES - 1}")

    t0 = time.time()
    while True:
        t = time.time() - t0
        for slot, conn in conns:
            # Each unit on its own small circle, offset so they don't overlap.
            r = 0.0008
            ang = t * 0.2 + slot
            lat = BASE_LAT + 0.0015 * slot + r * math.sin(ang)
            lon = BASE_LON + 0.0015 * slot + r * math.cos(ang)
            hdg_deg = (math.degrees(ang) + 90) % 360
            conn.mav.heartbeat_send(
                mavutil.mavlink.MAV_TYPE_QUADROTOR,
                mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA, 0, 0, 0,
            )
            conn.mav.global_position_int_send(
                int(t * 1000),                  # time_boot_ms
                int(lat * 1e7), int(lon * 1e7),
                int(BASE_MSL_M * 1000),         # alt mm MSL
                int(20_000),                    # relative_alt mm (20 m above home)
                0, 0, 0,                        # vx, vy, vz cm/s
                int(hdg_deg * 100),             # hdg centideg
            )
        time.sleep(1.0 / RATE_HZ)


if __name__ == "__main__":
    main()
