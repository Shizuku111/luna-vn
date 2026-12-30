import { useCallback, useEffect, useState } from "react";
import { MessagePlugin } from "@/components/Message";
import { setBangumiMaxConcurrent as applyBangumiMaxConcurrent } from "@/features/bangumi/bangumiConcurrency";
import { toErrorMessage } from "@/utils/errorMessage";
import { applyAppearance } from "./applyAppearance";
import {
  getLaunchAtStartup,
  setLaunchAtStartup as saveLaunchAtStartup,
} from "./autostart";
import {
  AppearanceMode,
  BANGUMI_MAX_CONCURRENT_DEFAULT,
  CloseBehavior,
  clampBangumiMaxConcurrent,
  getAppearance,
  getBangumiMaxConcurrent,
  getCloseBehavior,
  getLEPath,
  getShowNsfw,
  getShowOriginalName,
  setAppearance as saveAppearance,
  setBangumiMaxConcurrent as saveBangumiMaxConcurrent,
  setCloseBehavior as saveCloseBehavior,
  setLEPath as saveLEPath,
  setShowNsfw as saveShowNsfw,
  setShowOriginalName as saveShowOriginalName,
  type AppearanceModeValue,
  type CloseBehaviorValue,
} from "./storage/settingsStore";

export function useSettingsController() {
  const [showOriginalName, setShowOriginalNameState] = useState(true);
  const [showNsfw, setShowNsfwState] = useState(true);
  const [appearance, setAppearanceState] = useState<AppearanceModeValue>(
    AppearanceMode.Light,
  );
  const [LEPath, setLEPathState] = useState("");
  const [closeBehavior, setCloseBehaviorState] = useState<CloseBehaviorValue>(
    CloseBehavior.Ask,
  );
  const [launchAtStartup, setLaunchAtStartupState] = useState(false);
  const [bangumiMaxConcurrent, setBangumiMaxConcurrentState] = useState(
    BANGUMI_MAX_CONCURRENT_DEFAULT,
  );
  const [hydrating, setHydrating] = useState(true);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const [
          originalName,
          nsfw,
          nextAppearance,
          lePath,
          nextCloseBehavior,
          nextLaunchAtStartup,
          nextBangumiMaxConcurrent,
        ] = await Promise.all([
          getShowOriginalName(),
          getShowNsfw(),
          getAppearance(),
          getLEPath(),
          getCloseBehavior(),
          getLaunchAtStartup(),
          getBangumiMaxConcurrent(),
        ]);
        if (!cancelled) {
          setShowOriginalNameState(originalName);
          setShowNsfwState(nsfw);
          setAppearanceState(nextAppearance);
          applyAppearance(nextAppearance);
          setLEPathState(lePath);
          setCloseBehaviorState(nextCloseBehavior);
          setLaunchAtStartupState(nextLaunchAtStartup);
          setBangumiMaxConcurrentState(nextBangumiMaxConcurrent);
          applyBangumiMaxConcurrent(nextBangumiMaxConcurrent);
        }
      } finally {
        if (!cancelled) {
          setHydrating(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const setShowOriginalName = useCallback((value: boolean) => {
    setShowOriginalNameState(value);
    void saveShowOriginalName(value).catch((err) => {
      setShowOriginalNameState((current) => (current === value ? !value : current));
      MessagePlugin.error(toErrorMessage(err, "保存显示设置失败"));
    });
  }, []);

  const setShowNsfw = useCallback(async (value: boolean) => {
    setShowNsfwState(value);
    try {
      await saveShowNsfw(value);
    } catch (err) {
      setShowNsfwState((current) => (current === value ? !value : current));
      MessagePlugin.error(toErrorMessage(err, "保存 NSFW 设置失败"));
    }
  }, []);

  const setAppearance = useCallback(
    (value: AppearanceModeValue) => {
      const previous = appearance;
      setAppearanceState(value);
      applyAppearance(value);
      void saveAppearance(value).catch((err) => {
        setAppearanceState((current) => {
          if (current !== value) return current;
          applyAppearance(previous);
          return previous;
        });
        MessagePlugin.error(toErrorMessage(err, "保存外观设置失败"));
      });
    },
    [appearance],
  );

  const setLEPath = useCallback(
    (value: string) => {
      const previous = LEPath;
      setLEPathState(value);
      void saveLEPath(value).catch((err) => {
        setLEPathState((current) => (current === value ? previous : current));
        MessagePlugin.error(toErrorMessage(err, "保存 Locale Emulator 路径失败"));
      });
    },
    [LEPath],
  );

  const setCloseBehavior = useCallback(
    (value: CloseBehaviorValue) => {
      const previous = closeBehavior;
      setCloseBehaviorState(value);
      void saveCloseBehavior(value).catch((err) => {
        setCloseBehaviorState((current) => (current === value ? previous : current));
        MessagePlugin.error(toErrorMessage(err, "保存关闭行为失败"));
      });
    },
    [closeBehavior],
  );

  const setLaunchAtStartup = useCallback(async (value: boolean) => {
    setLaunchAtStartupState(value);
    try {
      await saveLaunchAtStartup(value);
    } catch {
      setLaunchAtStartupState(!value);
      throw new Error("设置开机自动启动失败");
    }
  }, []);

  const setBangumiMaxConcurrent = useCallback(
    (value: number) => {
      const next = clampBangumiMaxConcurrent(value);
      const previous = bangumiMaxConcurrent;
      setBangumiMaxConcurrentState(next);
      applyBangumiMaxConcurrent(next);
      void saveBangumiMaxConcurrent(next).catch((err) => {
        setBangumiMaxConcurrentState((current) => {
          if (current !== next) return current;
          applyBangumiMaxConcurrent(previous);
          return previous;
        });
        MessagePlugin.error(toErrorMessage(err, "保存并发设置失败"));
      });
    },
    [bangumiMaxConcurrent],
  );

  return {
    showOriginalName,
    setShowOriginalName,
    showNsfw,
    setShowNsfw,
    appearance,
    setAppearance,
    LEPath,
    setLEPath,
    closeBehavior,
    setCloseBehavior,
    launchAtStartup,
    setLaunchAtStartup,
    bangumiMaxConcurrent,
    setBangumiMaxConcurrent,
    hydrating,
  };
}
