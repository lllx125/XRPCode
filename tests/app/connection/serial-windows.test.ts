// Robot id of a COM port from `reg query` output (specs/connection.md → serial.ts, #169).
import { expect, it, vi } from "vitest";

vi.mock("serialport", () => ({ SerialPort: { list: async () => [] } }));
import { robotIdsByPort } from "../../../app/src/connection/transports/serial";

const USB = "HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Enum\\USB";
const OUTPUT = [
  `${USB}\\VID_1B4F&PID_0046\\874514E6E5BB48A3`,
  "    ContainerID    REG_SZ    {aaaa}",
  `${USB}\\VID_1B4F&PID_0046\\874514E6E5BB48A3\\Device Parameters`,
  `${USB}\\VID_1B4F&PID_0046\\5&1234&0&2`,
  "    ContainerID    REG_SZ    {bbbb}",
  `${USB}\\VID_1B4F&PID_0046&MI_00\\6&1&0&0000`,
  "    ContainerID    REG_SZ    {aaaa}",
  `${USB}\\VID_1B4F&PID_0046&MI_00\\6&1&0&0000\\Device Parameters`,
  "    PortName    REG_SZ    COM10",
  `${USB}\\VID_1B4F&PID_0046&MI_00\\6&2&0&0000`,
  "    ContainerID    REG_SZ    {bbbb}",
  `${USB}\\VID_1B4F&PID_0046&MI_00\\6&2&0&0000\\Device Parameters`,
  "    PortName    REG_SZ    COM11",
].join("\r\n");

it("maps a port to the serial of the device with the same ContainerID", () => {
  expect([...robotIdsByPort(OUTPUT)]).toEqual([["COM10", "874514e6e5bb48a3"]]);
  expect(robotIdsByPort("").size).toBe(0);
});
