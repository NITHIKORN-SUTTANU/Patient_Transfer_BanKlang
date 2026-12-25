import {test} from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import {monthlyRequest,monthlyReport,monthlyFile,outcomes} from '../server/monthly-report.mjs'

const villages=Array.from({length:12},(_,i)=>({id:`v${i+1}`,number:i+1,name:`หมู่บ้าน ${i+1}`}))
const row=outcome=>({village_id:'v1',mobility:'standard',hospital_id:'h1',hospital_name:'โรงพยาบาล',vehicle_id:null,driver_id:null,outcome,approved:false})
const capture=cohort=>monthlyReport({query:async()=>({rows:[{cohort,villages}]})},{role:'admin'},'2030-12','2030-11-12T00:00:00Z')

test('month contract rejects ambiguous dates, formats and client authority',()=>{
 for(const month of ['2030-00','2030-13','2030-1','0000-01','9999-12','2030-01-01',null])assert.throws(()=>monthlyRequest({month}))
 assert.throws(()=>monthlyRequest({month:'2030-01',format:'pdf'}))
 assert.throws(()=>monthlyRequest({month:'2030-01',role:'admin'}))
 assert.deepEqual(monthlyRequest({month:'2030-02'}),{month:'2030-02'})
})
test('outcomes partition the cohort; approval and cancelled totals are separate; rates use specified denominator',async()=>{
 const cohort=outcomes.map(row);cohort[0].approved=true;cohort[1].approved=true
 const report=await capture(cohort)
 assert.equal(report.summary.requests,12)
 assert.equal(outcomes.reduce((n,key)=>n+report.summary[key],0),12)
 assert.equal(report.summary.approvedActivity,2)
 assert.equal(report.summary.cancelledCombined,2)
 assert.equal(report.summary.completionRate,'33.3')
 assert.equal(report.periodEnd,'2031-01-01T00:00:00+07:00')
 assert.equal(report.villages.length,12)
 assert.equal(report.villages[0].requests,12)
 assert.equal(report.villages[1].completionRate,'N/A')
 for(const dimension of ['hospital','vehicle','driver','mobility','outcome'])assert.equal(report.groups.filter(g=>g.dimension===dimension).reduce((n,g)=>n+g.requests,0),12)
 assert.equal(report.groups.find(g=>g.dimension==='vehicle').key,'unassigned')
 const file=await monthlyFile(report),book=new ExcelJS.Workbook();await book.xlsx.load(file.buffer)
 assert.equal(book.worksheets.length,3)
 const service=new Map(book.getWorksheet('สรุปบริการ').getSheetValues().filter(Boolean).map(values=>[values[1],values[2]]))
 assert.equal(service.get('คำขอทั้งหมด'),12);assert.equal(service.get('อัตราสำเร็จ (%)'),33.3);assert.equal(service.get('รวม'),12)
 assert.equal(service.get('ยกเลิกรวม (failed_pickup + other_cancelled)'),2)
 // Every table's visible results add up to its requests, and its total row matches the cohort.
 for(const name of ['สรุปตามหมู่บ้าน','โรงพยาบาลและกองรถ']){
  const rows=book.getWorksheet(name).getSheetValues().filter(values=>typeof values?.[2]==='number')
  for(const values of rows)assert.equal(values.slice(3,9).reduce((a,b)=>a+b,0),values[2])
  for(const values of rows.filter(values=>values[1]==='รวม'))assert.equal(values[2],12)
 }
})
test('FR-056 trips that never got a vehicle are counted beside, not on top of, the outcomes',async()=>{
 const report=await capture([{...row('other_cancelled'),no_vehicle:true},row('other_cancelled')])
 assert.equal(report.summary.noVehicle,1);assert.equal(report.summary.other_cancelled,2);assert.equal(report.summary.requests,2);assert.equal(report.villages[0].noVehicle,1)
})
test('empty and excluded-only cohorts have N/A rather than zero; near rounding boundaries remain exact',async()=>{
 assert.equal((await capture([])).summary.completionRate,'N/A')
 assert.equal((await capture([row('rejected'),row('other_cancelled'),row('requested')])).summary.completionRate,'N/A')
 assert.equal((await capture([row('completed')])).summary.completionRate,'100.0')
 assert.equal((await capture([row('aborted')])).summary.completionRate,'0.0')
 assert.equal((await capture([...Array.from({length:2},()=>row('completed')),row('failed_pickup')])).summary.completionRate,'66.7')
})
test('resource attribution counts once per ID and retains distinct recorded labels as literal text',async()=>{
 const a={...row('completed'),vehicle_id:'vehicle',vehicle_name_snapshot:'=HYPERLINK("bad")',vehicle_plate_snapshot:'001'},b={...a,outcome:'aborted',vehicle_name_snapshot:'ชื่อเก่า'}
 const report=await capture([a,b]),group=report.groups.find(g=>g.dimension==='vehicle')
 assert.equal(group.requests,2);assert.match(group.label,/ชื่อเก่า/)
 const book=new ExcelJS.Workbook();await book.xlsx.load((await monthlyFile(report)).buffer)
 const values=book.getWorksheet('โรงพยาบาลและกองรถ').getColumn(1).values
 const text=values.find(v=>typeof v==='string'&&v.includes('HYPERLINK'))
 assert.equal(typeof text,'string')
})
test('FR-058 counts are also split by direction',async()=>{
 const report=await capture([{...row('completed'),direction:'TO_HOSPITAL'},{...row('rejected'),direction:'TO_HOSPITAL'},{...row('completed'),direction:'TO_HOME'}])
 const groups=report.groups.filter(g=>g.dimension==='direction')
 assert.deepEqual(groups.map(g=>[g.key,g.label,g.requests]),[['TO_HOME','โรงพยาบาล → บ้าน',1],['TO_HOSPITAL','บ้าน → โรงพยาบาล',2]])
 assert.equal(groups.reduce((n,g)=>n+g.requests,0),report.summary.requests)
})
