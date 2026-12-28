#!/usr/bin/env python3
"""面板一直开着，系统时间真的走过月底、元旦、2 月底：流量清零、自动续期、到期提醒、账单、定时任务、按天的统计对不对。
SQLite 和 PostgreSQL 各起一个面板，一起跨。每次把系统时间拨到零点前四分多钟，等它自己走过零点，再等后台任务跑完，然后查结果。

所有期望的日期都是照着日历另外数好、写死在下面表里的，没有用面板的算法。
用法（要 root；会改系统时间和时区，只能在专门的测试机上跑，跑完改回来）：run.py year|feb|leap
"""
import collections, os, secrets, shutil, subprocess, sys, threading, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib
from lib import MB, Clock, Fleet, Node, Panel, check, cn, last, same, say, ts, wait_until

SEG = sys.argv[1] if len(sys.argv) > 1 else "year"
ROOT = "/tmp/nlx-clock"
HERE = os.path.dirname(os.path.abspath(__file__))
HOOK = 18399
INBOUND = "/api/admin/v1/notification/inbound/endpoints"
NEAR = 5 * 700_000  # 流量对数时允许差几次上报：零点那一刻的一次、页面几秒钟的缓存
# 拨到零点前几秒：拨一次等于机器刚从休眠里醒来，头 3 分钟面板不判断谁离线，等它过去以后还要够跑一轮后台任务，零点前的宽限期提醒才发得出来；
# 过零点后等几秒再查：后台任务一分钟一轮，定时任务半分钟一轮
BEFORE, AFTER = 255, 66


def T(name, *per, **kw):
    """看流量清零的节点。per：每次跨零点的（跨之前的周期起点，跨之后的周期起点）。"""
    return dict(name=name, per=per, **kw)


def R(name, first, cycle, exps, steps=None, tell=(), **kw):
    """看自动续期的节点。first：到期日；exps：每次跨过以后的到期日；steps：先后续到哪几天（每续一次一条通知）；tell：总共该收到哪几条到期提醒。"""
    return dict(name=name, first=first, cycle=cycle, exps=exps, steps=steps or [], tell=tell, **kw)


def Q(name, bursts, want, **kw):
    """看流量提醒的节点，上限 1000 MB。bursts：第几次跨越之前用掉多少 MB；want：总共该收到的（到 80%、用完、周期重置）条数。"""
    return dict(name=name, bursts=bursts, want=want, limit=1000 * MB, **kw)


ONE, TODAY = "将在 1 天后到期", "今天到期"
D3, D7 = "将在 3 天后到期", "将在 7 天后到期"
QUARTER, YEAR = dict(cycle="quarterly"), dict(cycle="yearly")


def anchor(day, **kw):
    return dict(cycleSource="independent", anchorTime=ts(day), **kw)


BILL = dict(cycleSource="billing")
DAILY, WEEKLY, FIRST, D31, NEWYEAR, LEAP, NOON = "每天", "每周一", "每月1日", "每月31日", "元旦", "2月29日", "下午4点"
CRON = {DAILY: "0 0 * * *", WEEKLY: "0 0 * * 1", FIRST: "0 0 1 * *", D31: "0 0 31 * *", NEWYEAR: "0 0 1 1 *", LEAP: "0 0 29 2 *", NOON: "0 16 * * *"}

PLAN = {
    "year": dict(
        zone="America/New_York",
        days=["2026-12-31", "2027-01-01", "2027-01-04"],
        months=[("2026-12", "2027-12"), ("2027-01", "2028-01"), ("2027-01", "2028-01")],  # 续费日历：从本月到明年这个月
        traffic=[
            T("重置1", ("2026-12-01", "2026-12-01"), ("2026-12-01", "2027-01-01"), ("2027-01-01", "2027-01-01"), reset=1),
            T("重置15", ("2026-12-15", "2026-12-15"), ("2026-12-15", "2026-12-15"), ("2026-12-15", "2026-12-15"), reset=15),
            T("重置29", ("2026-12-29", "2026-12-29"), ("2026-12-29", "2026-12-29"), ("2026-12-29", "2026-12-29"), reset=29),
            T("重置30", ("2026-12-30", "2026-12-30"), ("2026-12-30", "2026-12-30"), ("2026-12-30", "2026-12-30"), reset=30),
            T("重置31", ("2026-11-30", "2026-12-31"), ("2026-12-31", "2026-12-31"), ("2026-12-31", "2026-12-31"), reset=31),
            T("重置1日9点半", ("2026-12-01 09:30", "2026-12-01 09:30"), ("2026-12-01 09:30", "2026-12-01 09:30"), ("2027-01-01 09:30", "2027-01-01 09:30"),
              reset=1, traffic=dict(resetMinute=570)),
            T("按季", ("2026-10-01", "2026-10-01"), ("2026-10-01", "2027-01-01"), ("2027-01-01", "2027-01-01"), traffic=anchor("2025-10-01", **QUARTER)),
            T("按年", ("2026-01-01", "2026-01-01"), ("2026-01-01", "2027-01-01"), ("2027-01-01", "2027-01-01"), traffic=anchor("2024-01-01", **YEAR)),
            T("按年2月29起", ("2026-02-28", "2026-02-28"), ("2026-02-28", "2026-02-28"), ("2026-02-28", "2026-02-28"), traffic=anchor("2024-02-29", **YEAR)),
            T("流量每7天", ("2026-12-25", "2026-12-25"), ("2026-12-25", "2027-01-01"), ("2027-01-01", "2027-01-01"), traffic=anchor("2026-12-04", cycle="custom", periodDays=7)),
            T("累计", ("", ""), ("", ""), ("", ""), traffic=dict(cycle="one_time", cycleSource="independent")),
            T("跟账单季付31", ("2026-10-01", "2026-10-01"), ("2026-10-01", "2027-01-01"), ("2027-01-01", "2027-01-01"), traffic=BILL,
              first="2026-12-31", cycle="quarterly", exps=["2026-12-31", "2027-03-31", "2027-03-31"], steps=["2027-03-31"], tell=(ONE, TODAY)),
            T("跟账单年付31", ("2026-01-01", "2026-01-01"), ("2026-01-01", "2027-01-01"), ("2027-01-01", "2027-01-01"), traffic=BILL,
              first="2026-12-31", cycle="yearly", exps=["2026-12-31", "2027-12-31", "2027-12-31"], steps=["2027-12-31"], tell=(ONE, TODAY)),
        ],
        renew=[
            R("月付30", "2026-12-30", "monthly", ["2027-01-30"] * 3, ["2027-01-30"], (TODAY,)),
            R("月付31", "2026-12-31", "monthly", ["2026-12-31", "2027-01-31", "2027-01-31"], ["2027-01-31"], (ONE, TODAY), roll=[1]),
            R("季付31", "2026-12-31", "quarterly", ["2026-12-31", "2027-03-31", "2027-03-31"], ["2027-03-31"], (ONE, TODAY)),
            R("半年付31", "2026-12-31", "semiannual", ["2026-12-31", "2027-06-30", "2027-06-30"], ["2027-06-30"], (ONE, TODAY)),
            R("年付31", "2026-12-31", "yearly", ["2026-12-31", "2027-12-31", "2027-12-31"], ["2027-12-31"], (ONE, TODAY)),
            R("两年付31", "2026-12-31", "two_yearly", ["2026-12-31", "2028-12-31", "2028-12-31"], ["2028-12-31"], (ONE, TODAY)),
            R("三年付31", "2026-12-31", "three_yearly", ["2026-12-31", "2029-12-31", "2029-12-31"], ["2029-12-31"], (ONE, TODAY)),
            R("每45天", "2026-12-31", "custom", ["2026-12-31", "2027-02-14", "2027-02-14"], ["2027-02-14"], (ONE, TODAY), period=45),
            R("周日到期", "2027-01-03", "monthly", ["2027-01-03", "2027-01-03", "2027-02-03"], ["2027-02-03"], (D3, TODAY)),
            # 离线：先等 3 天宽限期，到 1 月 3 日最后一秒；没开「离线视为未续费」的照样续，开了的记为失败
            R("离线", "2026-12-31", "monthly", ["2026-12-31", "2026-12-31", "2027-01-31"], ["2027-01-31"], (ONE, TODAY), online=False, grace=2),
            R("离线算没续", "2026-12-31", "monthly", ["2026-12-31"] * 3, [], (ONE, TODAY), online=False, strict=True, grace=2, failed=1),
            R("停用", "2026-12-31", "monthly", ["2026-12-31", "2026-12-31", "2027-01-31"], ["2027-01-31"], (ONE, TODAY), status=0, grace=2),
            R("停用不宽限", "2026-12-31", "monthly", ["2026-12-31", "2027-01-31", "2027-01-31"], ["2027-01-31"], (ONE, TODAY), status=0, graceDays=0),
            R("没开自动续", "2026-12-31", "monthly", ["2026-12-31"] * 3, [], (ONE, TODAY), auto=False),
            R("一次性", "2026-12-31", "one_time", ["2026-12-31"] * 3, [], (ONE, TODAY)),
            R("提醒1月1日", "2027-01-01", "monthly", ["2027-01-01"] * 3, [], (ONE, TODAY), auto=False),
            R("提醒1月4日", "2027-01-04", "yearly", ["2027-01-04"] * 3, [], (D3, ONE, TODAY), auto=False),
            R("提醒1月7日", "2027-01-07", "yearly", ["2027-01-07"] * 3, [], (D7, D3), auto=False),
            R("提醒1月8日停用", "2027-01-08", "yearly", ["2027-01-08"] * 3, [], (D7,), auto=False, status=0),
        ],
        quota=[
            Q("额度1日", {0: 850, 1: 200, 2: 850}, (2, 1, 1), reset=1),
            Q("额度15日", {0: 850, 1: 200, 2: 10}, (1, 1, 0), reset=15),
            Q("额度31日", {0: 1050, 1: 850}, (1, 1, 1), reset=31),
            Q("额度跟账单季付", {0: 850, 2: 1050}, (1, 1, 1), traffic=BILL, first="2026-12-31", cycle="quarterly", exps=["2026-12-31", "2027-03-31", "2027-03-31"],
              steps=["2027-03-31"], tell=(ONE, TODAY)),
        ],
        calendar=[("月付31", 1, ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30", "2027-07-31", "2027-08-31", "2027-09-30",
                                "2027-10-31", "2027-11-30", "2027-12-31"]),
                  ("季付31", 1, ["2027-03-31", "2027-06-30", "2027-09-30", "2027-12-31"]), ("每45天", 1, ["2027-02-14", "2027-03-31", "2027-05-15", "2027-06-29", "2027-08-13",
                                                                                      "2027-09-27", "2027-11-11", "2027-12-26"])],
        runs=[[DAILY, D31], [DAILY, FIRST, NEWYEAR], [DAILY, WEEKLY]],
        nexts=[{DAILY: "2027-01-01", WEEKLY: "2027-01-04", FIRST: "2027-01-01", D31: "2027-01-31", NEWYEAR: "2027-01-01", LEAP: "2028-02-29"},
               {DAILY: "2027-01-02", WEEKLY: "2027-01-04", FIRST: "2027-02-01", D31: "2027-01-31", NEWYEAR: "2028-01-01", LEAP: "2028-02-29"},
               {DAILY: "2027-01-05", WEEKLY: "2027-01-11", FIRST: "2027-02-01", D31: "2027-01-31", NEWYEAR: "2028-01-01", LEAP: "2028-02-29"}],
        buttons=[("月付31", [("+1 期", "2027-02-28"), ("+1 期", "2027-03-31")]), ("季付31", [("+1 期", "2027-06-30"), ("+1 期", "2027-09-30")]),
                 ("年付31", [("+1 期", "2028-12-31")]), ("每45天", [("+1 期", "2027-03-31")]), ("提醒1月7日", [("+1 月", "2027-02-07"), ("+3 月", "2027-05-07"), ("+1 年", "2028-05-07")])],
        forecast=(80, 1130), added="2027-02-01", ui=1, range={"重置1": "01-01 – 02-01", "跟账单年付31": "2027-01-01 – 2028-01-01"},
        open=dict(expire={"月付31": ("今日到期", "30天"), "提醒1月7日": ("7天", "6天")}, reset="重置1")),
    "feb": dict(
        zone="Etc/UTC",
        days=["2027-01-31", "2027-02-01", "2027-02-28", "2027-03-01"],
        months=[("2027-01", "2028-01"), ("2027-02", "2028-02"), ("2027-02", "2028-02"), ("2027-03", "2028-03")],
        traffic=[
            T("重置1", ("2027-01-01", "2027-01-01"), ("2027-01-01", "2027-02-01"), ("2027-02-01", "2027-02-01"), ("2027-02-01", "2027-03-01"), reset=1),
            T("重置15", ("2027-01-15", "2027-01-15"), ("2027-01-15", "2027-01-15"), ("2027-02-15", "2027-02-15"), ("2027-02-15", "2027-02-15"), reset=15),
            T("重置28", ("2027-01-28", "2027-01-28"), ("2027-01-28", "2027-01-28"), ("2027-01-28", "2027-02-28"), ("2027-02-28", "2027-02-28"), reset=28),
            T("重置29", ("2027-01-29", "2027-01-29"), ("2027-01-29", "2027-01-29"), ("2027-01-29", "2027-02-28"), ("2027-02-28", "2027-02-28"), reset=29),
            T("重置30", ("2027-01-30", "2027-01-30"), ("2027-01-30", "2027-01-30"), ("2027-01-30", "2027-02-28"), ("2027-02-28", "2027-02-28"), reset=30),
            T("重置31", ("2026-12-31", "2027-01-31"), ("2027-01-31", "2027-01-31"), ("2027-01-31", "2027-02-28"), ("2027-02-28", "2027-02-28"), reset=31),
            T("按季11月1起", ("2026-11-01", "2026-11-01"), ("2026-11-01", "2027-02-01"), ("2027-02-01", "2027-02-01"), ("2027-02-01", "2027-02-01"),
              traffic=anchor("2026-11-01", **QUARTER)),
            T("按季11月30起", ("2026-11-30", "2026-11-30"), ("2026-11-30", "2026-11-30"), ("2026-11-30", "2027-02-28"), ("2027-02-28", "2027-02-28"),
              traffic=anchor("2026-11-30", **QUARTER)),
            T("按年3月1起", ("2026-03-01", "2026-03-01"), ("2026-03-01", "2026-03-01"), ("2026-03-01", "2026-03-01"), ("2026-03-01", "2027-03-01"),
              traffic=anchor("2025-03-01", **YEAR)),
            T("按年2月29起", ("2026-02-28", "2026-02-28"), ("2026-02-28", "2026-02-28"), ("2026-02-28", "2027-02-28"), ("2027-02-28", "2027-02-28"),
              traffic=anchor("2024-02-29", **YEAR)),
            T("流量每30天", ("2027-01-01", "2027-01-31"), ("2027-01-31", "2027-01-31"), ("2027-01-31", "2027-01-31"), ("2027-01-31", "2027-01-31"),
              traffic=anchor("2027-01-01", cycle="custom", periodDays=30)),
            # 跟随账单：到期日的第二天开始新一期，和账单写的账期一样
            T("跟账单季付30", ("2026-10-31", "2027-01-31"), ("2027-01-31", "2027-01-31"), ("2027-01-31", "2027-01-31"), ("2027-01-31", "2027-01-31"), traffic=BILL,
              first="2027-01-30", cycle="quarterly", exps=["2027-04-30"] * 4, steps=["2027-04-30"], tell=(TODAY,)),
            T("跟账单半年付31", ("2026-08-01", "2026-08-01"), ("2026-08-01", "2027-02-01"), ("2027-02-01", "2027-02-01"), ("2027-02-01", "2027-02-01"), traffic=BILL,
              first="2027-01-31", cycle="semiannual", exps=["2027-01-31", "2027-07-31", "2027-07-31", "2027-07-31"], steps=["2027-07-31"], tell=(ONE, TODAY)),
            T("跟账单季付11月30起", ("2026-12-01", "2026-12-01"), ("2026-12-01", "2026-12-01"), ("2026-12-01", "2026-12-01"), ("2026-12-01", "2027-03-01"), traffic=BILL,
              first="2026-11-30", before=["3m"], cycle="quarterly", exps=["2027-02-28", "2027-02-28", "2027-02-28", "2027-05-30"], steps=["2027-05-30"], tell=(ONE, TODAY)),
            T("跟账单年付28", ("2026-03-01", "2026-03-01"), ("2026-03-01", "2026-03-01"), ("2026-03-01", "2026-03-01"), ("2026-03-01", "2027-03-01"), traffic=BILL,
              first="2027-02-28", cycle="yearly", exps=["2027-02-28", "2027-02-28", "2027-02-28", "2028-02-28"], steps=["2028-02-28"], tell=(ONE, TODAY)),
        ],
        renew=[
            R("月付31", "2027-01-31", "monthly", ["2027-01-31", "2027-02-28", "2027-02-28", "2027-03-31"], ["2027-02-28", "2027-03-31"], (ONE, TODAY) * 2, roll=[1, 3]),
            R("月付30", "2027-01-30", "monthly", ["2027-02-28", "2027-02-28", "2027-02-28", "2027-03-30"], ["2027-02-28", "2027-03-30"], (TODAY, ONE, TODAY)),
            R("月付29", "2027-01-29", "monthly", ["2027-02-28", "2027-02-28", "2027-02-28", "2027-03-29"], ["2027-02-28", "2027-03-29"], (ONE, TODAY)),
            R("月付28", "2027-02-28", "monthly", ["2027-02-28", "2027-02-28", "2027-02-28", "2027-03-28"], ["2027-03-28"], (ONE, TODAY)),
            R("季付31", "2027-01-31", "quarterly", ["2027-01-31", "2027-04-30", "2027-04-30", "2027-04-30"], ["2027-04-30"], (ONE, TODAY)),
            R("年付31", "2027-01-31", "yearly", ["2027-01-31", "2028-01-31", "2028-01-31", "2028-01-31"], ["2028-01-31"], (ONE, TODAY)),
            # 编辑页上从 1 月 31 日点「+1 期」保存的，和直接把日期填成 2 月 28 日的
            R("页面顺延31", "2027-01-31", "monthly", ["2027-02-28", "2027-02-28", "2027-02-28", "2027-03-31"], ["2027-03-31"], (ONE, TODAY), edit=("2027-02-28", 31)),
            R("页面填28", "2027-01-31", "monthly", ["2027-02-28", "2027-02-28", "2027-02-28", "2027-03-28"], ["2027-03-28"], (ONE, TODAY), edit=("2027-02-28", 0)),
            R("年付28", "2027-02-28", "yearly", ["2027-02-28", "2027-02-28", "2027-02-28", "2028-02-28"], ["2028-02-28"], (ONE, TODAY)),
            R("年付2月29起", "2024-02-29", "yearly", ["2027-02-28", "2027-02-28", "2027-02-28", "2028-02-29"], ["2028-02-29"], (ONE, TODAY), before=["1y"] * 3),
            R("半年付8月31起", "2026-08-31", "semiannual", ["2027-02-28", "2027-02-28", "2027-02-28", "2027-08-31"], ["2027-08-31"], (ONE, TODAY), before=["6m"]),
            R("每30天", "2027-01-30", "custom", ["2027-03-01"] * 4, ["2027-03-01"], (TODAY, ONE, TODAY), period=30),
            R("每1天", "2027-01-30", "custom", ["2027-01-31", "2027-02-01", "2027-02-28", "2027-03-01"],
              ["2027-01-31", "2027-02-01", "2027-02-27", "2027-02-28", "2027-03-01"], (TODAY,) * 6, period=1),
            R("离线", "2027-01-31", "monthly", ["2027-01-31", "2027-01-31", "2027-02-28", "2027-02-28"], ["2027-02-28"], (ONE, TODAY) * 2, online=False, grace=2),
            R("停用不宽限", "2027-02-28", "monthly", ["2027-02-28", "2027-02-28", "2027-02-28", "2027-03-28"], ["2027-03-28"], (ONE, TODAY), status=0, graceDays=0),
            R("提醒2月8日", "2027-02-08", "yearly", ["2027-02-08"] * 4, [], (D7,), auto=False),
            R("提醒3月3日", "2027-03-03", "yearly", ["2027-03-03"] * 4, [], (D3,), auto=False),
            R("提醒3月7日", "2027-03-07", "yearly", ["2027-03-07"] * 4, [], (D7,), auto=False),
            R("提醒3月8日", "2027-03-08", "yearly", ["2027-03-08"] * 4, [], (D7,), auto=False),
        ],
        quota=[
            Q("额度1日", {0: 850, 2: 1050}, (1, 1, 2), reset=1),
            Q("额度31日", {0: 850, 1: 850, 3: 1050}, (2, 1, 2), reset=31),
            Q("额度30日", {0: 850, 3: 850}, (2, 0, 1), reset=30),
            Q("额度跟账单季付30", {0: 850}, (1, 0, 1), traffic=BILL, first="2027-01-30", cycle="quarterly", exps=["2027-04-30"] * 4, steps=["2027-04-30"], tell=(TODAY,)),
        ],
        calendar=[("月付31", 3, ["2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30", "2027-07-31", "2027-08-31", "2027-09-30", "2027-10-31", "2027-11-30",
                                "2027-12-31", "2028-01-31", "2028-02-29"]),
                  ("月付28", 3, ["2027-03-28", "2027-04-28", "2027-05-28", "2027-06-28", "2027-07-28", "2027-08-28", "2027-09-28", "2027-10-28", "2027-11-28",
                                "2027-12-28", "2028-01-28", "2028-02-28"])],
        runs=[[DAILY, D31], [DAILY, FIRST, WEEKLY], [DAILY], [DAILY, FIRST, WEEKLY]],
        nexts=[{DAILY: "2027-02-01", WEEKLY: "2027-02-01", FIRST: "2027-02-01", D31: "2027-03-31", NEWYEAR: "2028-01-01", LEAP: "2028-02-29"},
               {DAILY: "2027-02-02", WEEKLY: "2027-02-08", FIRST: "2027-03-01", D31: "2027-03-31", NEWYEAR: "2028-01-01", LEAP: "2028-02-29"},
               {DAILY: "2027-03-01", WEEKLY: "2027-03-01", FIRST: "2027-03-01", D31: "2027-03-31", NEWYEAR: "2028-01-01", LEAP: "2028-02-29"},
               {DAILY: "2027-03-02", WEEKLY: "2027-03-08", FIRST: "2027-04-01", D31: "2027-03-31", NEWYEAR: "2028-01-01", LEAP: "2028-02-29"}],
        buttons=[("月付31", [("+1 期", "2027-03-31"), ("+1 期", "2027-04-30"), ("+1 期", "2027-05-31")]), ("月付30", [("+1 月", "2027-03-30")]), ("月付28", [("+1 期", "2027-03-28")]),
                 ("年付2月29起", [("+1 期", "2028-02-29")]), ("半年付8月31起", [("+1 期", "2027-08-31")])],
        forecast=(500, 4910), added="2027-03-28", ui=2, range={"重置31": "02-28 – 03-31", "按年2月29起": "2027-02-28 – 2028-02-29"},
        open=dict(expire={"月付31": ("1天", "今日到期"), "提醒3月7日": ("8天", "7天")}, reset="重置28")),
    "leap": dict(
        zone="Pacific/Kiritimati",  # UTC+14，比北京时间早 6 小时换日
        days=["2027-05-01", "2028-02-29", "2028-03-01"],
        months=[("2027-05", "2028-05"), ("2028-02", "2029-02"), ("2028-03", "2029-03")],
        traffic=[
            T("重置1", ("2027-04-01", "2027-05-01"), ("2028-02-01", "2028-02-01"), ("2028-02-01", "2028-03-01"), reset=1),
            T("重置28", ("2027-04-28", "2027-04-28"), ("2028-02-28", "2028-02-28"), ("2028-02-28", "2028-02-28"), reset=28),
            T("重置29", ("2027-04-29", "2027-04-29"), ("2028-01-29", "2028-02-29"), ("2028-02-29", "2028-02-29"), reset=29),
            T("重置30", ("2027-04-30", "2027-04-30"), ("2028-01-30", "2028-02-29"), ("2028-02-29", "2028-02-29"), reset=30),
            T("重置31", ("2027-04-30", "2027-04-30"), ("2028-01-31", "2028-02-29"), ("2028-02-29", "2028-02-29"), reset=31),
            T("按季2月1起", ("2027-02-01", "2027-05-01"), ("2028-02-01", "2028-02-01"), ("2028-02-01", "2028-02-01"), traffic=anchor("2027-02-01", **QUARTER)),
            T("按季5月31起", ("2027-02-28", "2027-02-28"), ("2027-11-30", "2028-02-29"), ("2028-02-29", "2028-02-29"), traffic=anchor("2027-05-31", **QUARTER)),
            T("按年2月29起", ("2027-02-28", "2027-02-28"), ("2027-02-28", "2028-02-29"), ("2028-02-29", "2028-02-29"), traffic=anchor("2024-02-29", **YEAR)),
            T("按年3月1起", ("2027-03-01", "2027-03-01"), ("2027-03-01", "2027-03-01"), ("2027-03-01", "2028-03-01"), traffic=anchor("2025-03-01", **YEAR)),
            T("跟账单年付28", ("2027-03-01", "2027-03-01"), ("2027-03-01", "2028-02-29"), ("2028-02-29", "2028-02-29"), traffic=BILL,
              first="2028-02-28", cycle="yearly", exps=["2028-02-28", "2029-02-28", "2029-02-28"], steps=["2029-02-28"], tell=(TODAY,)),
            T("跟账单年付29", ("2027-03-01", "2027-03-01"), ("2027-03-01", "2027-03-01"), ("2027-03-01", "2028-03-01"), traffic=BILL,
              first="2024-02-29", before=["1y"] * 4, cycle="yearly", exps=["2028-02-29", "2028-02-29", "2029-02-28"], steps=["2029-02-28"], tell=(ONE, TODAY)),
            T("跟账单季付30", ("2027-01-31", "2027-05-01"), ("2028-01-31", "2028-01-31"), ("2028-01-31", "2028-01-31"), traffic=BILL,
              first="2027-04-30", cycle="quarterly", exps=["2027-07-30", "2028-04-30", "2028-04-30"], steps=["2027-07-30", "2028-04-30"], tell=(TODAY,)),
        ],
        renew=[
            R("月付31", "2027-03-31", "monthly", ["2027-05-31", "2028-02-29", "2028-03-31"], ["2027-05-31", "2028-02-29", "2028-03-31"], (TODAY, ONE, TODAY),
              before=["1m"], held="2027-04-30", roll=[0, 2]),
            R("月付30", "2027-04-30", "monthly", ["2027-05-30", "2028-02-29", "2028-03-30"], ["2027-05-30", "2028-02-29", "2028-03-30"], (TODAY, ONE, TODAY)),
            R("月付29", "2028-02-29", "monthly", ["2028-02-29", "2028-02-29", "2028-03-29"], ["2028-03-29"], (ONE, TODAY)),
            R("月付28", "2028-02-28", "monthly", ["2028-02-28", "2028-03-28", "2028-03-28"], ["2028-03-28"], (TODAY,)),
            R("季付31", "2027-01-31", "quarterly", ["2027-07-31", "2028-04-30", "2028-04-30"], ["2027-07-31", "2028-04-30"], (TODAY,), before=["3m"], held="2027-04-30"),
            R("季付29", "2028-02-29", "quarterly", ["2028-02-29", "2028-02-29", "2028-05-29"], ["2028-05-29"], (ONE, TODAY)),
            R("半年付29", "2028-02-29", "semiannual", ["2028-02-29", "2028-02-29", "2028-08-29"], ["2028-08-29"], (ONE, TODAY)),
            R("年付29", "2024-02-29", "yearly", ["2028-02-29", "2028-02-29", "2029-02-28"], ["2029-02-28"], (ONE, TODAY), before=["1y"] * 4),
            R("年付28", "2028-02-28", "yearly", ["2028-02-28", "2029-02-28", "2029-02-28"], ["2029-02-28"], (TODAY,)),
            R("两年付29", "2028-02-29", "two_yearly", ["2028-02-29", "2028-02-29", "2030-02-28"], ["2030-02-28"], (ONE, TODAY)),
            R("三年付29", "2028-02-29", "three_yearly", ["2028-02-29", "2028-02-29", "2031-02-28"], ["2031-02-28"], (ONE, TODAY)),
            R("每366天", "2027-02-28", "custom", ["2028-02-29", "2028-02-29", "2029-03-01"], ["2028-02-29", "2029-03-01"], (ONE, TODAY), period=366),
            R("离线宽限1天", "2028-02-28", "monthly", ["2028-02-28", "2028-02-28", "2028-03-28"], ["2028-03-28"], (TODAY,), online=False, graceDays=1, grace=1),
            R("停用不宽限", "2028-02-28", "monthly", ["2028-02-28", "2028-03-28", "2028-03-28"], ["2028-03-28"], (TODAY,), status=0, graceDays=0),
            R("提醒3月3日", "2028-03-03", "yearly", ["2028-03-03"] * 3, [], (D3,), auto=False),
            R("提醒3月4日", "2028-03-04", "yearly", ["2028-03-04"] * 3, [], (D3,), auto=False),
            R("提醒3月7日", "2028-03-07", "yearly", ["2028-03-07"] * 3, [], (D7,), auto=False),
        ],
        quota=[
            Q("额度1日", {0: 850, 1: 850}, (2, 0, 2), reset=1),
            Q("额度31日", {0: 850, 1: 850}, (2, 0, 2), reset=31),
            Q("额度29日", {0: 850, 1: 1050}, (1, 1, 2), reset=29),
        ],
        calendar=[("月付31", 2, ["2028-03-31", "2028-04-30", "2028-05-31", "2028-06-30", "2028-07-31", "2028-08-31", "2028-09-30", "2028-10-31", "2028-11-30",
                                "2028-12-31", "2029-01-31", "2029-02-28"]),
                  ("季付29", 2, ["2028-05-29", "2028-08-29", "2028-11-29", "2029-02-28"])],
        runs=[[DAILY, FIRST], [DAILY, LEAP], [DAILY, FIRST]],
        nexts=[{DAILY: "2027-05-02", WEEKLY: "2027-05-03", FIRST: "2027-06-01", D31: "2027-05-31", NEWYEAR: "2028-01-01", LEAP: "2028-02-29"},
               {DAILY: "2028-03-01", WEEKLY: "2028-03-06", FIRST: "2028-03-01", D31: "2028-03-31", NEWYEAR: "2029-01-01", LEAP: "2032-02-29"},
               {DAILY: "2028-03-02", WEEKLY: "2028-03-06", FIRST: "2028-04-01", D31: "2028-03-31", NEWYEAR: "2029-01-01", LEAP: "2032-02-29"}],
        buttons=[("年付29", [("+1 年", "2029-02-28"), ("+1 年", "2030-02-28"), ("+1 年", "2031-02-28"), ("+1 年", "2032-02-29")]), ("月付31", [("+1 期", "2028-03-31")]),
                 ("月付29", [("+1 期", "2028-03-29")]), ("季付29", [("+1 期", "2028-05-29")]), ("月付28", [("+1 期", "2028-04-28")])],
        forecast=(170, 810), added="2028-03-29", ui=1, range={"重置31": "02-29 – 03-31", "按年2月29起": "2028-02-29 – 2029-02-28"},
        open=dict(expire={"月付28": ("今日到期", "28天"), "提醒3月7日": ("8天", "7天")}, reset="按年2月29起")),
}[SEG]
r31 = next(x for x in PLAN["traffic"] if x["name"] == "重置31")  # 按量付费、没填到期时间的：账期跟着流量重置日走
PLAN["traffic"].append(dict(r31, name="按量付费31", paygo=True))
r1 = next(x for x in PLAN["traffic"] if x["name"] == "重置1")  # 开跑前把本期用量校准成 500 MB 的：只管这一期，清零以后从 0 算
PLAN["traffic"].append(dict(r1, name="校准过", calib=500 * MB))
DAYS = PLAN["days"]
SPECS = PLAN["traffic"] + PLAN["renew"] + PLAN["quota"]
SEED_FROM = ts("2026-01-01 12:00")


def seeded(day_ts):
    """补进去的历史流量：每天中午一笔，数字按天递增，算错一天就对不上。"""
    return ((day_ts - SEED_FROM) // 86400 + 1) * MB


def before(x, a, z):
    """[a, z) 里开跑以前就有的用量。"""
    if "calib" in x:
        return x["calib"] if a < ts(DAYS[0]) - 86400 else 0
    return sum(seeded(d) for d in range(SEED_FROM, ts(DAYS[0]) - 86400, 86400) if a <= d < z)


# ---------- 准备 ----------

def prepare(p, fleet):
    p.start()
    p.first_login()
    p.post("/api/admin/v1/notification/webhook/config", {"name": "本地", "enabled": True, "url": f"http://127.0.0.1:{HOOK}/hook/{p.name}", "method": "POST",
           "headers": {"Content-Type": "application/json"}, "body_template": '{"t":"{{title}}","m":"{{message}}"}', "timeout": 5000, "retry_count": 1, "rate_limit": 1000})
    p.post("/api/admin/v1/notification/policy", {"defaultChannels": ["webhook"], "sourceDisplay": "none", "doNotDisturb": {"enabled": False, "start": "23:00", "end": "08:00", "days": []}})
    rules = {r["name"]: r["id"] for r in p.get("/api/admin/v1/notification/alert-rules?limit=200")["data"]}
    p.api("PUT", "/api/admin/v1/notification/alert-rules/" + rules["续费提醒"], {"condition": {"events": ["reminder", "success", "failed", "grace"], "reminderDays": [7, 3, 1, 0]}}, must=True)
    p.api("PUT", "/api/admin/v1/notification/alert-rules/" + rules["状态汇总"], {"enabled": True, "condition": {"events": {"statusSummary": True}, "params": {"times": ["00:00"]}}}, must=True)
    # 真探针：跑定时脚本、做探测
    tok = p.post("/api/admin/v1/node-enrollments", {"validityMinutes": 60})["data"]["token"]
    agent = p.dir + "/data/agents/nodelux-agent-linux-amd64"
    subprocess.run([agent, "register", "--panel", p.base, "--key", tok, "--config", p.dir + "/agent.json", "--allow-exec"], capture_output=True)
    p.agent = subprocess.Popen(["bash", "-c", f'while :; do "{agent}" run --config "{p.dir}/agent.json" >> "{p.dir}/agent.log" 2>&1; sleep 1; done'], start_new_session=True)
    p.real = lib.json.load(open(p.dir + "/agent.json"))["sid"]
    p.post(f"/admin/servers/{p.real}/edit", {"name": "真机器", "status": 2})  # 私有：访客要有分享链接才看得到
    p.post("/api/admin/monitor/targets", {"name": "端口", "host": "127.0.0.1", "port": HOOK, "test_type": "tcping", "address_family": "auto", "mode": "specific", "node_ids": [p.real]})
    p.post("/api/admin/monitor/targets", {"name": "网页", "test_type": "http", "mode": "specific", "node_ids": [p.real], "probe_config": {
        "version": 2, "enabled": True, "url": f"http://127.0.0.1:{HOOK}/", "method": "GET", "bodyType": "json", "expectedStatus": [], "assertion": {"operator": "", "value": ""},
        "followRedirects": True, "publicStatusEnabled": True}})
    p.sid, p.sims, p.fee = {}, {}, {}
    p.post("/admin/merchants/add", {"name": "测试商家"})  # 有商家时，账单报告才按商家汇总续费预计
    rows = []
    for x in SPECS:
        data = {}
        if x.get("traffic"):
            data["traffic"] = x["traffic"]
        if x.get("cycle"):
            b = {"price": 10, "currency": "CNY", "cycle": x["cycle"], "autoRenew": x.get("auto", True)}
            if "period" in x:
                b["periodDays"] = x["period"]
            if "graceDays" in x:
                b["graceDays"] = x["graceDays"]
            if x.get("strict"):
                b["offlineAsNoRenew"] = True
            data["billing"] = b
        if x.get("paygo"):
            data["billing"] = {"billingMode": "paygo", "currency": "CNY", "cycle": "monthly", "paygo": {"pricePerGiBCents": 100}}
        key = secrets.token_hex(24)
        data["api"] = {"mode": False, "key": key}
        form = {"name": x["name"], "status": 1, "traffic_limit": x.get("limit", 0), "traffic_reset_day": x.get("reset", 1), "data": data}
        if x.get("first"):
            form["expire_time"] = last(x["first"])
        sid = p.sid[x["name"]] = p.post("/admin/servers/add", form)["data"]["sid"]
        if x.get("calib"):
            p.post(f"/admin/servers/{sid}/edit", {"traffic_calibration_value": x["calib"], "calibration_mode": "override"})
        if x.get("edit"):
            day, orig = x["edit"]
            p.post(f"/admin/servers/{sid}/edit", {"expire_time": last(day), "renew_day": orig, "data": {"billing": data["billing"]}})
        for per in x.get("before", []):
            p.post(f"/api/admin/servers/{sid}/renew", {"period": per})
        if x.get("status") == 0:
            p.post(f"/admin/servers/{sid}/edit", {"status": 0})
        elif x.get("online", True):
            n = p.sims[x["name"]] = Node(p.port, sid, key, x["name"])
            n.full = 700_000 if "per" in x else 0  # 每次上报涨多少
        if "per" in x and "calib" not in x:
            first = ts(DAYS[0]) - 86400
            rows += [(sid, d * 1000, seeded(d)) for d in range(SEED_FROM, first, 86400)]
    for i in range(0, len(rows), 400):
        p.sql("INSERT INTO traffic_hourly(sid,ts,rx,tx) VALUES" + ",".join(f"('{s}',{t},{n},0)" for s, t, n in rows[i:i + 400]))
    fleet.nodes += p.sims.values()
    p.task = {}
    for name, cron in CRON.items():
        r = p.post("/api/admin/scheduled-tasks", {"type": "agent_script", "name": name, "enabled": True, "cronExpr": cron, "params": {"sid": p.real, "script": "date +%s", "timeoutSec": 30}})
        p.task[r["data"]["id"]] = name
    r = p.get("/api/admin/scheduled-tasks")["data"]["tasks"]
    for x in r:
        if x["type"] == "database_backup":
            p.api("DELETE", "/api/admin/scheduled-tasks/" + x["id"])
    p.backup = p.post("/api/admin/scheduled-tasks", {"type": "database_backup", "name": "备份", "enabled": True, "cronExpr": "0 0 * * *",
                      "params": {"syncWebDav": False, "retention": {"mode": "count", "keepCount": 2}}})["data"]["id"]
    r = p.post(INBOUND, {"name": "每晚心跳", "kind": "heartbeat", "sid": None, "schedule": {"type": "daily", "time": "00:00"}, "graceSec": 900})["data"]
    p.beat = r["id"]
    p.beat_url = p.get(f"{INBOUND}/{p.beat}")["data"]["address"].split("/api/", 1)[1]
    if SEG == "year":
        report_on(p)
    say(f"  {p.name}：{len(SPECS)} 台节点、{len(p.task)} 个脚本任务准备好了，用了 {time.monotonic() - p.up:.0f} 秒")


# ---------- 每次跨越 ----------

def frame(p):
    return p.get("/api/allnode_status")["data"]


def starts(p, i, when):
    """每台节点的周期起点和本期用量。"""
    now, f = time.time(), frame(p)
    for x in PLAN["traffic"]:
        want = x["per"][i][when]
        n = f.get(p.sid[x["name"]])
        if not n:
            check(f"{p.name} {x['name']}：在线", False)
            continue
        s, got = n["traffic_stats"], ts(want) if want else 0
        title = f"{p.name} {x['name']}：{'过零点前' if when == 0 else '过零点后'}本期从 {want or '一开始'} 算起"
        if not same(title, cn(s["period_start"]), cn(got)):
            continue
        base = before(x, got, now)
        exp = base + p.sims[x["name"]].moved(got, now + 1)
        used = s["used"]
        if x.get("paygo"):
            b = summary(p, x["name"])
            same(f"{p.name} {x['name']}：账期的起点", cn(b["period_start"]), cn(got))
            used = b["used_bytes"]
        if abs(used - exp) > NEAR:
            check(f"{p.name} {x['name']}：本期用量", False, f"页面 {used / MB:.1f} MB，应该是 {exp / MB:.1f} MB（其中刚上报的 {(exp - base) / MB:.1f}）")
        else:
            lib.PASS += 1


def history(p, i):
    """按天、按月的历史：昨天那一柱、上一期那一柱要和报上去的对得上。"""
    day = DAYS[i]
    now = time.time()
    d0, d1 = ts(day) - 86400, ts(day)
    for x in PLAN["traffic"]:
        sim = p.sims[x["name"]]
        r = p.get(f"/stats/{p.sid[x['name']]}/traffic")["data"]
        ds, ms = r["history"]["ds"], r["history"]["ms"]
        bad = []
        if [cn(b["start"] / 1000, "%Y-%m-%d") for b in ds[-2:]] != [cn(d0, "%Y-%m-%d"), day] or len(ds) != 31:
            bad.append("按天的柱子：" + str([cn(b["start"] / 1000) for b in ds[-3:]]))
        for b, a, z in ((ds[-2], d0, d1), (ds[-1], d1, now + 1)):
            if abs(b["in"] - sim.moved(a, z)) > NEAR:
                bad.append(f"{cn(a, '%m-%d')} 这天 {b['in'] / MB:.1f} MB，报上去的是 {sim.moved(a, z) / MB:.1f} MB")
        if "reset" in x and "calib" not in x and x["per"][i][0] != x["per"][i][1]:
            a, z = ts(x["per"][i][0]), ts(x["per"][i][1])
            want = before(x, a, z) + sim.moved(a, z)
            b = ms[-2]
            if b["start"] != a * 1000 or b["end"] != z * 1000 or abs(b["in"] - want) > NEAR:
                bad.append(f"上一期 {cn(b['start'] / 1000)}～{cn(b['end'] / 1000)} {b['in'] / MB:.1f} MB，应该是 {x['per'][i][0]}～{x['per'][i][1]} {want / MB:.1f} MB")
        today = frame(p)[p.sid[x["name"]]]["traffic_stats"]["today_used"] if x["name"] == "重置15" else None
        if today is not None and abs(today - sim.moved(d1, now + 5)) > NEAR:
            bad.append(f"今日流量 {today / MB:.1f} MB，零点以后报上去 {sim.moved(d1, now) / MB:.1f} MB")
        if bad:
            check(f"{p.name} {x['name']}：历史流量", False, "；".join(bad))
        else:
            lib.PASS += 1


def expiry(p, i):
    rows = dict(p.sql("SELECT sid, expire_time FROM servers"))
    f, day = frame(p), ts(DAYS[i])
    for x in SPECS:
        if "exps" not in x:
            continue
        sid, want = p.sid[x["name"]], x["exps"][i]
        same(f"{p.name} {x['name']}（{x['first']} 到期）：到期日是 {want}", cn(rows[sid], "%Y-%m-%d %H:%M:%S"), want + " 23:59:59")
        if sid in f and rows[sid] == last(want):
            left = (ts(want) - day) // 86400
            text = f"{left} 天" if left >= 0 else "已过期"
            if (f[sid]["days_until_expiry"], f[sid]["expire"]) != (left, text):
                check(f"{p.name} {x['name']}：剩余天数", False, f"{f[sid]['days_until_expiry']} {f[sid]['expire']}，应该是 {left} {text}")


def summary(p, name):
    r = p.get(f"/api/admin/servers/{p.sid[name]}/billing-summary")
    return (r.get("data") or r)["summary"]


def billing(p, i):
    """账期、手动调整、续费日历。"""
    for x in SPECS:
        if i not in x.get("roll", []):
            continue
        b = summary(p, x["name"])
        same(f"{p.name} {x['name']}：续期后新账期从今天开始", (cn(b["period_start"]), cn(b["period_end"], "%Y-%m-%d %H:%M:%S")), (DAYS[i] + " 00:00", x["exps"][i] + " 23:59:59"))
        same(f"{p.name} {x['name']}：上一期的手动调整不带到新一期", (p.fee.get(x["name"]), b["total_fee_cents"]), (1500, 1000))
    c = p.get("/api/admin/v1/dashboard/cost")["data"]["renewalCalendar"]
    same(f"{p.name} 续费日历：今天、起止月份", (c["today"], c["months"][0]["month"], c["months"][-1]["month"]), (DAYS[i],) + PLAN["months"][i])
    for name, at, want in PLAN["calendar"]:
        if at == i:
            got = [d["date"] for m in c["months"] for d in m["days"] for e in d["events"] if e["sid"] == p.sid[name]]
            same(f"{p.name} 续费日历：{name} 以后每次续费的日子", got, want)


def forecast(p):
    """账单报告里商家汇总的续费预计。"""
    r = p.get("/api/admin/billing-report/summary")
    m = [m for m in (r.get("data") or r)["merchants"] if m["key"] == "ungrouped"]
    same(f"{p.name} 账单报告：以后 30 天、12 个月要续多少钱", [round(m[0][k]["cny"] or 0) for k in ("renewal_30d", "renewal_12m")] if m else [], list(PLAN["forecast"]))


def rolled(p):
    """网络质量按天汇总：跨月、跨年都接得上，一天不少。"""
    want = sorted({cn(ts(d) - k * 86400, "%Y-%m-%d") for d in DAYS for k in (0, 1) if ts(DAYS[-1]) - ts(d) < 89 * 86400} - {DAYS[-1]})  # 只留 90 天
    same(f"{p.name} 网络质量按天汇总了哪些天", [cn(r[0], "%Y-%m-%d") for r in p.sql("SELECT DISTINCT ts FROM nq_d ORDER BY ts")], want)


def links(p, i, late):
    """登录、分享链接、安装授权：零点前开的过了零点照常能用，到期了就不能用。"""
    def usable():
        return p.raw("GET", f"/stats/{p.real}/latest?share_token={p.share}", cookies=False)[0], p.get("/api/admin/v1/node-enrollments/" + p.enroll)["data"]["usable"]
    if i == 0 and not late:
        r = p.post("/api/admin/v1/stats-share-tokens", {"sid": p.real, "expiresInSec": 86400, "remark": "跨零点"})["data"]
        p.share = lib.re.search(r"[0-9a-f]{48}", lib.json.dumps(r)).group(0)
        p.enroll = p.post("/api/admin/v1/node-enrollments", {"validityMinutes": 30})["data"]["id"]
        same(f"{p.name} 零点前开的分享链接、安装授权", usable(), (200, True))
    elif i == 0:
        same(f"{p.name} 过了零点，分享链接、安装授权照常", usable(), (200, True))
    elif i == len(DAYS) - 1 and not late:
        same(f"{p.name} 过期以后，分享链接、安装授权不能用", usable(), (404, False))


def tasks(p, i, seen):
    """定时脚本：到点的各跑一次，没到的不跑；下次执行排对。"""
    day = ts(DAYS[i])
    d = p.get("/api/admin/scheduled-tasks?runLimit=200")["data"]
    new = [r for r in d["runs"] if r["id"] not in seen]
    got = collections.Counter(p.task.get(r["taskId"], r["taskName"]) for r in new)
    same(f"{p.name} 定时任务：零点跑了哪些", dict(got), dict(collections.Counter(PLAN["runs"][i] + ["备份"])))
    for r in new:
        late = r["startedAt"] - day
        if r["status"] != "completed" or not 0 <= late <= 35:
            check(f"{p.name} 定时任务 {r['taskName']}：准时跑完", False, f"{r['status']} 晚了 {late} 秒 {r.get('error', '')}")
    nxt = {p.task[t["id"]]: cn(t["nextRunAt"], "%Y-%m-%d") for t in d["tasks"] if t["id"] in p.task and p.task[t["id"]] != NOON}
    same(f"{p.name} 定时任务：下次执行", nxt, PLAN["nexts"][i])
    files = [b["name"] for b in p.get("/api/admin/database-backups")["data"]["backups"]]
    auto = sorted(f for f in files if f.startswith("nodelux-auto-"))
    check(f"{p.name} 备份：文件名是今天（北京时间）的日期，最多留 2 份", auto and auto[-1].startswith("nodelux-auto-" + DAYS[i].replace("-", "") + "-0000") and len(auto) <= 2, auto)


def daily(p, i):
    """按天的条、图：最后一格是今天，天数不变。"""
    day = DAYS[i]
    svc = p.get("/api/service-status")["data"]["services"]
    h = svc[0]["history"] if svc else []
    same(f"{p.name} 服务状态：90 天，最后一格是今天，昨天那格有数据", (len(h), cn(h[-1]["start_at"]) if h else "", bool(h) and h[-2]["availability"] is not None), (90, day + " 00:00", True))
    for path, name, n in (("/api/admin/v1/dashboard/trends?metric=traffic_usage&range=7d", "控制台流量趋势", 7), ("/api/admin/v1/dashboard/trends?metric=load&range=30d", "控制台负载趋势", 30),
                          ("/api/admin/v1/dashboard/trends?metric=uptime&range=90d", "控制台在线率", 90)):
        pts = p.get(path)["data"]["points"]
        same(f"{p.name} {name}：{n} 天，最后一天是今天", (len(pts), pts[-1]["day"]), (n, day))
    b = p.get("/api/network-quality/nodes-overview?view=board&timeRange=30d")["data"]
    same(f"{p.name} 网络质量 30 天：最后一格从今天零点开始", cn(b["start"] + 29 * 86400), day + " 00:00")
    same(f"{p.name} 今天的登录次数从 0 开始", p.get("/api/admin/security/stats")["todayLogins"], 0)
    logs, y = p.dir + "/data/logs/", cn(ts(day) - 3600, "%Y-%m-%d")
    if os.path.getmtime(logs + "system.log") >= ts(day):  # 过了零点第一次写日志时才归档
        check(f"{p.name} 日志：昨天的已归档成 system-{y}.log", os.path.exists(f"{logs}system-{y}.log"), sorted(os.listdir(logs)))


def beat(p, i, early):
    """心跳：零点前后上报都算今天这次，下一次截止是明天零点。"""
    r = p.raw("GET", "/api/" + p.beat_url, cookies=False)
    if r[0] != 200:
        check(f"{p.name} 心跳上报", False, r)
    if not early:
        due = p.get(f"{INBOUND}/{p.beat}")["data"]["dueAt"]
        same(f"{p.name} 心跳：零点前后都报过，下一次截止是明天零点", cn(due / 1000 if due > 1e11 else due), cn(ts(DAYS[i]) + 86400))


def cross(clock, fleet, panels, i):
    day = DAYS[i]
    say(f"\n==== 第 {i + 1} 次：{cn(ts(day) - 86400, '%Y-%m-%d')} → {day}（机器时区 {PLAN['zone']}）")
    for n in fleet.nodes:
        n.rate = 0
    time.sleep(2.5)
    clock.set(ts(day) - BEFORE)
    time.sleep(3)
    for p in panels:
        p.login()
    for p in panels:
        for x in SPECS:
            if i in x.get("roll", []):  # 这一期加收 5 元，续期以后不该还在
                p.post(f"/api/admin/servers/{p.sid[x['name']]}/billing-adjustments", {"type": "debit", "amount": 5, "currency": "CNY", "reason": "跨零点"})
                p.fee[x["name"]] = summary(p, x["name"])["total_fee_cents"]
            n = p.sims.get(x["name"])
            if n:
                n.rate = n.full
                n.extra = x.get("bursts", {}).get(i, 0) * MB
    look = opened(panels[SEG != "leap"], ts(day)) if i == PLAN["ui"] and os.path.exists(ROOT + "/node_modules/playwright-core") else None
    time.sleep(6)
    seen = {}
    for p in panels:
        starts(p, i, 0)
        beat(p, i, True)
        links(p, i, False)
    wait_mid = ts(day) - 4
    wait_until(wait_mid)
    for p in panels:
        seen[p.name] = {r["id"] for r in p.get("/api/admin/scheduled-tasks?runLimit=200")["data"]["runs"]}
    wait_until(ts(day) + AFTER)
    look and look()
    for p in panels:
        say(f"-- {p.name} 过了零点，现在 {cn(time.time(), '%Y-%m-%d %H:%M:%S')}")
        starts(p, i, 1)
        history(p, i)
        expiry(p, i)
        billing(p, i)
        tasks(p, i, seen[p.name])
        daily(p, i)
        beat(p, i, False)
        links(p, i, True)
        n = sum(1 for t, a, b in p.told(ts(day)) if a == "状态汇总")
        same(f"{p.name} 状态汇总：零点发一次", n, 1)
        check(f"{p.name} 真探针：时间跳过以后照常在线", p.real in (f := frame(p)) and time.time() - f[p.real]["last_online"] < 60, f.get(p.real, {}).get("last_online"))


PAGES = [("首页", "/"), ("网络质量", "/network-quality"), ("服务状态", "/service-status"), ("控制台", "/admin/dashboard"), ("服务器列表", "/admin/servers"),
         ("账单报告", "/admin/billing-report"), ("定时任务", "/admin/scheduled-tasks"), ("日志", "/admin/log-management"), ("审计", "/admin/audit"),
         ("通知", "/admin/notification#events"), ("数据与存储", "/admin/settings#tab-storage")]


def drive(p, **job):
    """开浏览器照着 job 走一遍，返回打印出来的各行。"""
    f = ROOT + "/job.json"
    lib.json.dump(dict(job, shots=bool(os.environ.get("SHOTS"))), open(f, "w"))
    r = subprocess.run(["node", HERE + "/ui.js", p.base, p.PW, f], capture_output=True, text=True, env=dict(os.environ, NODE_PATH=ROOT + "/node_modules"), timeout=400)
    return r, [l.split("\t") for l in r.stdout.splitlines()]


def opened(p, day):
    """首页从零点前一直开到零点后，不刷新。返回一个函数：等它看完，核对剩余天数和本期流量有没有跟着变。"""
    o, out = PLAN["open"], []
    cells = [[n, p.sid[n], "EXPIRE_TIME"] for n in o["expire"]] + [[o["reset"], p.sid[o["reset"]], "TRAFFIC"]]
    t = threading.Thread(target=lambda: out.append(drive(p, home={"at": [day - 8, day + AFTER], "cells": cells})))
    t.start()

    def done():
        t.join(120)
        rows = [x[1:] for x in out[0][1] if x[0] == "卡"] if out else []
        got = {n: tuple(x[2] for x in rows if x[0] == n) for n in list(o["expire"]) + [o["reset"]]}
        same(f"{p.name} 首页开着过零点：剩余天数跟着变", {n: got[n] for n in o["expire"]}, o["expire"])
        use = [float(m[1]) * 1024 ** " KMGT".index(m[2] or " ") for m in (lib.re.search(r"([\d.]+)\s*([KMGT]?)", x) for x in got[o["reset"]]) if m]
        check(f"{p.name} 首页开着过零点：{o['reset']} 的本期流量清零", len(use) == 2 and use[0] > 5 * use[1], got[o["reset"]])
    return done


def browser(p, i):
    """元旦当天、2 月 28 日、29 日：各页面有没有报错，日期的字对不对，编辑页点「+1 期」算到哪天。"""
    say(f"\n==== 浏览器打开各页（{p.name}，{cn(time.time())}）")
    if not os.path.exists(ROOT + "/node_modules/playwright-core"):
        say("  跳过：这台机器没有 Chrome 或装不上 playwright-core")
        return
    pages = [list(x) for x in PAGES] + [["节点详情", "/stats/" + p.sid["重置1"]], ["到期节点详情", "/stats/" + p.sid["月付31"]]]
    renew = [[n, p.sid[n], [c for c, _ in w]] for n, w in PLAN["buttons"]]
    r, rows = drive(p, pages=pages, renew=renew, range=[[n, p.sid[n]] for n in PLAN["range"]], add=True)
    for x in rows:
        if x[0] in ("时间", "字", "页", "图", "数"):
            say("   ", "\t".join(x))
    bad = ["：".join(x[1:]) for x in rows if x[0] == "错"] + ["钟点写成 24 点：" + "：".join(x[1:]) for x in rows if x[0] == "字" and lib.re.search(r"\b24:\d\d", x[2])]
    check(f"{p.name} 浏览器：各页面没有报错", not bad and r.returncode == 0, "；".join(bad) + r.stderr[-300:])
    money = [float(lib.re.sub(r"[^\d.]", "", x[2]) or 0) for x in rows if x[0] == "数"]
    same(f"{p.name} 账单报告页：30 天、12 个月续费预计", money, [float(n) for n in PLAN["forecast"]])
    e = p.sql("SELECT expire_time FROM servers WHERE name='页面新加'")
    same(f"{p.name} 添加页：填了价格没填到期时间的，自动填成一个月后那天的最后一秒", cn(e[0][0], "%Y-%m-%d %H:%M:%S") if e else "没加上", PLAN["added"] + " 23:59:59")
    same(f"{p.name} 编辑页写的流量周期", {x[1]: x[2] for x in rows if x[0] == "期"}, {n: "流量周期 " + w for n, w in PLAN["range"].items()})
    got = {x[1]: (x[2], x[3]) for x in rows if x[0] == "续"}
    for n, w in PLAN["buttons"]:
        same(f"{p.name} 编辑页 {n}：依次点 {'、'.join(c for c, _ in w)}", got.get(n, ("", ""))[1], " ".join(d for _, d in w))


WEEKLY_ID = "nodelux-weekly-report"


def report_on(p):
    """装上随附的「运行周报」，每周一零点发。"""
    pk = "/api/admin/plugins/" + WEEKLY_ID
    g = [x["grants"] for x in p.get("/api/admin/packages/market")["data"]["packages"] if x["id"] == WEEKLY_ID][0]
    p.api("PUT", pk + "/approve", {"grants": g, "pending": True}, must=True)
    p.post("/api/admin/packages/install", {"bundled": WEEKLY_ID})
    for _ in range(40):
        if p.api("GET", f"/api/plugins/{WEEKLY_ID}/overview").get("success"):
            break
        time.sleep(0.5)
    p.api("PUT", pk + "/settings", {"settings": {"frequency": "每周", "weekday": "周一", "hour": 0}, "expectedRevision": 0}, must=True)


def reported(p):
    """周报：1 月 4 日（周一）零点那一期，只发一份，统计的是上周一到这周一。"""
    got = [b for t, a, b in p.told() if "运行周报" in a]
    want = ["统计范围：2026-12-28 ~ 2027-01-04（北京时间）", "· 提醒1月4日：今天到期（2027-01-04）", "· 离线算没续：已过期 4 天（2026-12-31）", "· 提醒1月7日：3 天后到期（2027-01-07）"]
    check(f"{p.name} 运行周报：只发一份，跨年的统计范围和到期天数", len(got) == 1 and all(w in got[0] for w in want), got)


def cleanup(panels):
    """面板重启后清理旧数据、旧日志：按天数算，跨年照常。每张表放一条刚过期的、一条还没到期的。
    分钟数据用另一台节点的名字：重启时会把它汇总成小时数据，混在一起就分不清了。"""
    now, D = int(time.time()), 86400
    rows = [("metrics_m", "ts", 1000, 3), ("metrics_h", "ts", 1000, 91), ("nq_m", "ts", 1, 3), ("nq_h", "ts", 1, 32), ("nq_d", "ts", 1, 90), ("audit_logs", "created_at", 1000, 90),
            ("notify_deliveries", "created_at", 1, 60)]
    for p in panels:
        for t, col, k, keep in rows:
            for age in (keep + 1, keep - 1):
                at = (now - age * D) * k
                p.sql({"metrics_m": f"INSERT INTO metrics_m(sid,ts,cpu) VALUES('oldmin',{at},1)", "metrics_h": f"INSERT INTO metrics_h(sid,ts,cpu) VALUES('old',{at},1)",
                       "audit_logs": f"INSERT INTO audit_logs(event_type,created_at) VALUES('old',{at})",
                       "notify_deliveries": f"UPDATE notify_deliveries SET created_at={at} WHERE id=(SELECT {'min' if age > keep else 'max'}(id) FROM notify_deliveries)"}.get(
                       t, f"INSERT INTO {t}(sid,tid,ts,avg) VALUES('old','old',{at},1)"))
        for age in (15, 13):
            f = f"{p.dir}/data/logs/system-{cn(now - age * D, '%Y-%m-%d')}.log"
            open(f, "a").write('{"timestamp":1,"level":"INFO","source":"system","message":"old"}\n')
            os.utime(f, (now - age * D,) * 2)
        p.sql("UPDATE servers SET last_online=? WHERE sid=?", ts("2026-11-20 03:12"), p.sid["离线"])
        p.stop()
        p.start()
    wait_until(time.time() + 135)
    p = panels[0]
    if os.path.exists(ROOT + "/node_modules/playwright-core"):
        p.login()
        r, seen = drive(p, home={"at": [0], "cells": [["离线", p.sid["离线"], "LAST_ONLINE"]]})
        same("首页：去年就离线的节点，日期带年份", [x[3] for x in seen if x[0] == "卡"], ["2026/11/20 03:12"])
    for p in panels:
        for t, col, k, keep in rows:
            who = {"audit_logs": "event_type='old'", "metrics_m": "sid='oldmin'", "notify_deliveries": f"created_at<{now - 50 * D}"}.get(t, "sid='old'")
            got = [round((now - r[0] / k) / D) for r in p.sql(f"SELECT {col} FROM {t} WHERE {who} ORDER BY {col}")]
            same(f"{p.name} {t} 保留 {keep} 天：{keep + 1} 天前的删掉、{keep - 1} 天前的留着", got, [keep - 1])
        logs = os.listdir(p.dir + "/data/logs")
        reported(p)
        same(f"{p.name} 日志保留 14 天", [f"system-{cn(now - a * D, '%Y-%m-%d')}.log" in logs for a in (15, 13)], [False, True])


def notices(p):
    """通知总账：每台节点该收到的一条不多、一条不少。"""
    told = p.told()
    for x in SPECS:
        name = x["name"]
        mine = [(t, a, b) for t, a, b in told if a.startswith(name + "：") or a.startswith(name + " ")]
        if "exps" in x:
            got = collections.Counter(a[len(name) + 1:] for t, a, b in mine if a.endswith("到期"))
            same(f"{p.name} {name}：到期提醒", dict(got), dict(collections.Counter(x["tell"])))
            old = x.get("held") or (x["exps"][0] if x.get("before") or x.get("edit") else x["first"])
            want = list(zip([old] + x["steps"], x["steps"]))
            got = [tuple(lib.re.findall(r"\d{4}-\d\d-\d\d", b)[:2]) for t, a, b in mine if "已自动顺延" in a]
            same(f"{p.name} {name}：每次顺延一条通知，写明从哪天到哪天", got, want)
            same(f"{p.name} {name}：宽限期提醒", sum("宽限期中" in a for t, a, b in mine), x.get("grace", 0))
            same(f"{p.name} {name}：续期失败提醒", sum("自动续期失败" in a for t, a, b in mine), x.get("failed", 0))
        if "want" in x:
            got = tuple(sum(k in a for t, a, b in mine) for k in ("用量达到 80%", "流量已用完", "流量周期已重置"))
            if not same(f"{p.name} {name}：流量提醒（到 80%、用完、新周期）", got, x["want"]):
                for t, a, b in mine:
                    say("      ", cn(t, "%m-%d %H:%M:%S"), a)
    fc = collections.Counter(a for t, a, b in told if "预计 3 天内用完" in a)
    say(f"    {p.name} 预测提醒：{dict(fc)}")
    other = collections.Counter(a for t, a, b in told if not any(a.startswith(x["name"]) for x in SPECS))
    say(f"    {p.name} 其它通知：{dict(other)}")


def main():
    shutil.rmtree(ROOT, ignore_errors=True)
    os.makedirs(ROOT)
    lib.serve_hook(HOOK)
    pw = "clock-Pass-9"
    subprocess.run(["systemctl", "start", "postgresql"])
    subprocess.run(["su", "postgres", "-c", f"psql -q -c 'DROP DATABASE IF EXISTS nlxclock' -c 'DROP ROLE IF EXISTS nlxclock' -c \"CREATE ROLE nlxclock LOGIN PASSWORD '{pw}'\" -c 'CREATE DATABASE nlxclock OWNER nlxclock'"],
                   capture_output=True)
    if shutil.which("google-chrome") and shutil.which("npm"):  # 拨了时间以后证书会过期，下载不了
        subprocess.run(f"cd {ROOT} && npm init -y && npm i -s playwright-core@1.49", shell=True, capture_output=True)
    clock, fleet = Clock(), Fleet()
    panels = []
    try:
        clock.zone(PLAN["zone"])
        clock.set(ts(DAYS[0]) - 4 * 3600, start=True)  # 从第一个零点前那天晚上 8 点开始准备：哪天跑结果都一样
        say("机器时区", time.strftime("%Z %z", time.localtime()) , open("/etc/timezone").read().strip() if os.path.exists("/etc/timezone") else "", "现在", cn(time.time()))
        panels = [Panel("sqlite", 18310, ROOT), Panel("pg", 18320, ROOT, f"postgresql://nlxclock:{pw}@127.0.0.1:5432/nlxclock")]
        for p in panels:
            prepare(p, fleet)
        fleet.start()
        time.sleep(5)
        off = [(n.name, getattr(n, "why", "")) for n in fleet.nodes if n.sock is None]
        check("模拟节点都连上了", not off, off[:5])
        for i in range(len(DAYS)):
            cross(clock, fleet, panels, i)
            if i == PLAN["ui"]:
                for p in panels:
                    forecast(p)
                browser(panels[SEG != "leap"], i)
        wait_until(ts(DAYS[-1]) + 170)  # 一天过完一分半以后才汇总
        for p in panels:
            rolled(p)
        say("\n==== 通知总账")
        for p in panels:
            notices(p)
        for p in panels:
            bad = [l for l in p.log().splitlines() if "level=ERROR" in l or "panic" in l]
            check(f"{p.name} 面板日志没有报错", not bad, "\n".join(bad[:5]))
        if SEG == "year":
            say("\n==== 清理旧数据")
            cleanup(panels)
    finally:
        fleet.on = False
        for p in panels:
            p.stop()
            if getattr(p, "agent", None):
                os.killpg(p.agent.pid, 9)
        clock.back()
    say(f"结果：通过 {lib.PASS}，失败 {lib.FAIL}")
    sys.exit(lib.FAIL > 0)


main()
