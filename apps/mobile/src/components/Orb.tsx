import React from "react";
import Svg, { Circle, Defs, Ellipse, RadialGradient, Stop } from "react-native-svg";

/** The glossy blue orb: radial gradient light blue → blue → deep navy, with a soft highlight. */
export function Orb({ size = 30 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Defs>
        <RadialGradient id="g" cx="35%" cy="30%" r="75%">
          <Stop offset="0" stopColor="#5AA8FF" />
          <Stop offset="0.45" stopColor="#2F5BEA" />
          <Stop offset="0.75" stopColor="#1B2A6B" />
          <Stop offset="1" stopColor="#0B0F2A" />
        </RadialGradient>
        <RadialGradient id="h" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.55" />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Circle cx="50" cy="50" r="50" fill="url(#g)" />
      <Ellipse cx="40" cy="27" rx="22" ry="13" fill="url(#h)" />
    </Svg>
  );
}
