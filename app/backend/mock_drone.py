"""Mock drones that BOTH emit telemetry and obey commands — no SITL required.

Each mock unit sends HEARTBEAT + GLOBAL_POSITION_INT on udp 127.0.0.1:(UDP_BASE_PORT+slot-1) and
also reads commands the backend sends back (arm / takeoff / goto), updating a simple simulated
state so Launch makes it climb and Move makes it fly. Units start GROUNDED (relative_alt 0).

    python mock_drone.py            # 6 grounded units on 14551..14556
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
CLIMB_RATE = 8.0  # m/s
APPROACH = 0.08  # fraction of remaining horizontal distance closed per tick


class MockUnit:
    def __init__(self, slot: int, conn):
        self.slot = slot
        self.conn = conn
        self.lat = BASE_LAT + 0.0015 * slot
        self.lon = BASE_LON + 0.0015 * slot
        self.rel_alt = 0.0  # grounded
        self.armed = False
        self.home_lat = self.lat  # where it launched from, for RTL
        self.home_lon = self.lon
        self.target_rel_alt = 0.0
        self.target_lat = self.lat
        self.target_lon = self.lon

    def handle_commands(self):
        while True:
            m = self.conn.recv_match(blocking=False)
            if m is None:
                return
            t = m.get_type()
            if t == "COMMAND_LONG":
                if m.command == mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM:
                    self.armed = m.param1 == 1  # arm (1) or disarm (0, incl. forced crash reaction)
                elif m.command == mavutil.mavlink.MAV_CMD_NAV_TAKEOFF:
                    self.armed = True
                    self.target_rel_alt = m.param7
                elif m.command == mavutil.mavlink.MAV_CMD_DO_SET_MODE:
                    self._set_mode(int(m.param2))  # Slice-4 verbs ride DO_SET_MODE
            elif t == "SET_POSITION_TARGET_GLOBAL_INT":
                self.target_lat = m.lat_int / 1e7
                self.target_lon = m.lon_int / 1e7
                self.target_rel_alt = m.alt

    def _set_mode(self, mode: int):
        # ArduCopter custom modes: LOITER=5 hold, RTL=6 return+land, LAND=9 descend in place.
        if mode == 5:  # Loiter / Hold / Stop — freeze over the current spot
            self.target_lat, self.target_lon = self.lat, self.lon
        elif mode == 6:  # RTL — fly home and come down
            self.target_lat, self.target_lon = self.home_lat, self.home_lon
            self.target_rel_alt = 0.0
        elif mode == 9:  # Land — descend in place
            self.target_lat, self.target_lon = self.lat, self.lon
            self.target_rel_alt = 0.0

    def step(self, dt: float):
        # vertical: climb/descend toward target
        dz = self.target_rel_alt - self.rel_alt
        self.rel_alt += max(-CLIMB_RATE * dt, min(CLIMB_RATE * dt, dz))
        # horizontal: ease toward target (only meaningful once airborne)
        self.lat += (self.target_lat - self.lat) * APPROACH
        self.lon += (self.target_lon - self.lon) * APPROACH

    def send(self, t: float):
        bearing = math.atan2(self.target_lon - self.lon, self.target_lat - self.lat)
        self.conn.mav.heartbeat_send(
            mavutil.mavlink.MAV_TYPE_QUADROTOR,
            mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA, 0, 0, 0,
        )
        self.conn.mav.global_position_int_send(
            int(t * 1000),
            int(self.lat * 1e7), int(self.lon * 1e7),
            int((BASE_MSL_M + self.rel_alt) * 1000),  # msl rises with altitude
            int(self.rel_alt * 1000),
            0, 0, 0,
            int((math.degrees(bearing) % 360) * 100),
        )


def main() -> None:
    units = [
        MockUnit(i + 1, mavutil.mavlink_connection(f"udpout:127.0.0.1:{UDP_BASE_PORT + i}", source_system=i + 1))
        for i in range(NUM_DRONES)
    ]
    print(f"mock_drone: {NUM_DRONES} grounded units on udp {UDP_BASE_PORT}..{UDP_BASE_PORT + NUM_DRONES - 1}")
    dt = 1.0 / RATE_HZ
    t0 = time.time()
    while True:
        t = time.time() - t0
        for u in units:
            u.handle_commands()
            u.step(dt)
            u.send(t)
        time.sleep(dt)


if __name__ == "__main__":
    main()
