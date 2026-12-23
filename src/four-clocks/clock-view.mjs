export function elapsedText(row) {
  if(row.status==='time-unconfirmed')return '时间无法确认'
  if(row.status==='record-unconfirmed')return '记录待核对'
  if(row.status==='no-record')return '尚无记录'
  if(!Number.isFinite(row.elapsedMs)||row.elapsedMs<0)throw Error('invalid_elapsed')
  const minutes=Math.floor(row.elapsedMs/60000)
  if(minutes===0)return '刚刚'
  const days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),mins=minutes%60
  return [days?`${days}天`:'',hours?`${hours}小时`:'',mins?`${mins}分钟`:''].filter(Boolean).join('')
}
