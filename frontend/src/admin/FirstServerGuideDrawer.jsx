import { useRef, useState } from "react";
import { StateLines as CA_1, StateView as S } from "../app/State";
import { publicPanelUrl, normalizeHttpUrl, EnrollWorkbench } from "./EnrollWorkbench";
import "../app/http";
import "./admin-router";
import { FormDrawerFooter, Button, Drawer } from "./admin-core";
import "./admin";
import "../app/format";
import "../app/traffic-libs";
import "../app/shared-utils";
import "../app/shared-libs";
import "../app/runtime";
export function FirstServerGuideDrawer({ open, installContext, loading = false, onRetry, onClose }) {
  const o = useRef(false);
  const [p, m] = useState(false);
  const e = installContext?.setting?.autodiscovery;
  const defaultReportServer =
    publicPanelUrl(installContext?.pageDefaultReportServer) ||
    normalizeHttpUrl(e?.reportServerUrl) ||
    publicPanelUrl(typeof location !== "undefined" ? location.origin : "");
  const a = () => onClose(o.current);
  return (
    <Drawer
      open={open}
      title="添加第一台服务器"
      description="在要监控的服务器上运行下面这条命令（Linux / macOS 以 root 执行），连上后会自动出现在控制台"
      size="wide"
      onClose={a}
      footer={
        <FormDrawerFooter
          left={
            <span className="inline-flex items-center gap-1.5">
              不方便运行命令？
              <a className="text-link" href="/admin/servers/add?mode=ssh">
                通过 SSH 由面板代装
              </a>
            </span>
          }
          extra={
            <Button size="sm" data-guide-dismiss="true" onClick={a}>
              {p ? "完成并刷新" : "稍后"}
            </Button>
          }
        />
      }
    >
      {open ? (
        installContext ? (
          <EnrollWorkbench
            variant="drawer"
            autoIssue
            showSettings={false}
            showSpecialNetwork={false}
            showJoinStatus
            groups={installContext.groups || []}
            defaultReportServer={defaultReportServer}
            installScriptUrl={e?.installScriptUrl || ""}
            initialMode={e?.defaultCommunicationMode === "passive" ? "passive" : "active"}
            initialAgentPort={Number(e?.defaultAgentPort) || 9999}
            initialValidityMinutes={
              e?.enrollmentValidityMinutes === null ? null : Number(e?.enrollmentValidityMinutes) || 30
            }
            initialGroupId={e?.defaultGroup || "default"}
            initialRequireApproval={e?.requireApproval !== false}
            initialReportServerUrl={e?.reportServerUrl || ""}
            onNodeConnected={() => {
              o.current = true;
              m(true);
            }}
          />
        ) : loading ? (
          <div className="py-4" data-guide-drawer-loading="true">
            <CA_1 count={4} />
          </div>
        ) : (
          <S
            kind="error"
            title="接入配置加载失败"
            reason="可重试，或前往添加服务器页配置"
            onRetry={onRetry}
          />
        )
      ) : null}
    </Drawer>
  );
}
