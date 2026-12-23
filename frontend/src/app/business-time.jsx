import { BusinessTime } from "./traffic-libs";
const BusinessTime_ = BusinessTime;
/** 浏览器不在东八区时，说明页面时间是哪个时区的；在东八区返回空 */
function zoneNote() {
  const hours = (480 + new Date().getTimezoneOffset()) / 60; // 比浏览器时区快几小时
  if (!hours) {
    return "";
  }
  return `页面时间均为北京时间（UTC+8），比你这里${hours > 0 ? "快" : "慢"} ${Math.abs(hours)} 小时`;
}
export { BusinessTime_ as BusinessTime, zoneNote };
