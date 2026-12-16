/** The in-app camera, for phones whose system camera does not answer a photo request. */
import { CameraView } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import { Modal, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { Button } from "../../ui/button";
import { answerShot, attachCameraHost, capture, type ShotRequest } from "./in-app-camera";

/** Mount once near the root; it shows the camera while a photo choice waits for a shot. */
export function InAppCameraHost() {
  const [request, setRequest] = useState<ShotRequest | undefined>(undefined);
  useEffect(() => attachCameraHost(setRequest), []);
  return request === undefined ? null : <InAppCamera request={request} />;
}

function InAppCamera({ request }: { readonly request: ShotRequest }) {
  const camera = useRef<CameraView>(null);
  // The shutter waits for the preview and fires once.
  const [shutter, setShutter] = useState<"warming" | "ready" | "shooting">("warming");
  const { bottom } = useSafeAreaInsets();
  const close = () => answerShot({ request, shot: { kind: "canceled" } });
  const shoot = () => {
    setShutter("shooting");
    fork(capture(request, camera.current));
  };
  return (
    <Modal animationType="slide" onRequestClose={close} statusBarTranslucent visible>
      <View className="flex-1 bg-black">
        <CameraView
          facing="back"
          onCameraReady={() => setShutter("ready")}
          onMountError={() => answerShot({ request, shot: { kind: "failed" } })}
          ref={camera}
          style={StyleSheet.absoluteFill}
        />
        <View
          className="mt-auto flex-row items-center justify-between gap-3 px-5 pt-4"
          style={{ paddingBottom: bottom + 16 }}
        >
          <Button label={t("Zavřít", "Закрити")} onPress={close} size="fit" variant="plain" />
          <Button
            disabled={shutter !== "ready"}
            label={t("Vyfotit", "Сфотографувати")}
            onPress={shoot}
            size="fit"
          />
        </View>
      </View>
    </Modal>
  );
}
