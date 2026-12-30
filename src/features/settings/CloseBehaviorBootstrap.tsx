import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { handleAppCloseRequest } from "./handleAppCloseRequest";

export function CloseBehaviorBootstrap() {
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    void (async () => {
      try {
        const dispose = await getCurrentWindow().onCloseRequested(async (event) => {
          event.preventDefault();
          await handleAppCloseRequest();
        });
        if (cancelled) {
          dispose();
          return;
        }
        unlisten = dispose;
      } catch (error) {
        console.error("注册窗口关闭监听失败", error);
      }
    })();

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  return null;
}
