import { useWindowDimensions } from "react-native";

/** A phone like the iPhone SE: headlines and home actions are smaller there, so the actions stay in view. */
export function useShortScreen(): boolean {
  return useWindowDimensions().height < 700;
}
