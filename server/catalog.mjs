export async function catalog(client,user,now=new Date()) {
  const {rows:hospitals}=await client.query(`SELECT h.id,h.name,h.location_id,ST_X(l.point::geometry) AS longitude,ST_Y(l.point::geometry) AS latitude
    FROM patient_transfer.hospitals h JOIN patient_transfer.locations l ON l.id=h.location_id WHERE h.active AND l.active ORDER BY h.name`)
  const {rows:villages}=await client.query('SELECT id,village_number AS number,name FROM patient_transfer.service_villages WHERE active ORDER BY village_number')
  const result={hospitals,villages}
  if(['dispatcher','admin'].includes(user.role)) {
    const {rows:vehicles}=await client.query(`SELECT v.id,v.name,v.plate,v.active,v.deleted_at IS NOT NULL AS deleted,to_json(v.capabilities) AS capabilities,
      EXISTS(SELECT 1 FROM patient_transfer.resource_holds h WHERE h.vehicle_id=v.id AND h.ends_at IS NULL) AS held FROM patient_transfer.vehicles v ORDER BY v.name`)
    const {rows:drivers}=await client.query(`SELECT d.id,u.display_name AS name,d.active AND u.active AND u.role='driver' AS active,d.deleted_at IS NOT NULL AS deleted,to_json(d.capabilities) AS capabilities,
      EXISTS(SELECT 1 FROM patient_transfer.resource_holds h WHERE h.driver_id=d.id AND h.ends_at IS NULL) AS held
      FROM patient_transfer.drivers d JOIN patient_transfer.users u ON u.id=d.user_id ORDER BY u.display_name`)
    const {rows:locations}=await client.query('SELECT id,name,kind,ST_Y(point::geometry) AS latitude,ST_X(point::geometry) AS longitude FROM patient_transfer.locations WHERE active ORDER BY kind,name')
    const {rows:[settings]}=await client.query('SELECT depot_location_id,revision FROM patient_transfer.service_settings')
    const {rows:closures}=await client.query("SELECT to_char(closed_on,'YYYY-MM-DD') AS date,reason FROM patient_transfer.service_closures WHERE active ORDER BY closed_on")
    if(user.role==='dispatcher') {
      // Dashboard driver status: a driver works today when an active window (service hours, not a
      // day off) overlaps today's Bangkok date. No personal details.
      const {rows:working}=await client.query(`SELECT DISTINCT w.driver_id AS id FROM patient_transfer.availability_windows w
        WHERE w.driver_id IS NOT NULL AND w.retired_at IS NULL
          AND w.starts_at<(($1::timestamptz AT TIME ZONE 'Asia/Bangkok')::date+1)::timestamp AT TIME ZONE 'Asia/Bangkok'
          AND w.ends_at>(($1::timestamptz AT TIME ZONE 'Asia/Bangkok')::date)::timestamp AT TIME ZONE 'Asia/Bangkok'`,[now])
      const ids=new Set(working.map(row=>row.id))
      // FR-060: dispatchers call a driver who has not left; citizens and other drivers never receive this list.
      const {rows:contacts}=await client.query('SELECT id,phone FROM patient_transfer.drivers')
      const phones=new Map(contacts.map(row=>[row.id,row.phone]))
      for(const driver of drivers) Object.assign(driver,{workingToday:ids.has(driver.id),phone:phones.get(driver.id)??null})
    }
    Object.assign(result,{vehicles,drivers,locations,depotLocationId:settings?.depot_location_id??null,configurationRevision:Number(settings?.revision??0),closures})
    if(user.role==='dispatcher') {
      // FR-059: which drivers are off on which coming days (FR-055), without the reason, which may be private.
      const {rows:off}=await client.query(`SELECT to_char(w.daily_on,'YYYY-MM-DD') AS date,array_agg(w.driver_id ORDER BY w.driver_id) AS "driverIds"
        FROM patient_transfer.availability_windows w JOIN patient_transfer.drivers d ON d.id=w.driver_id AND d.active AND d.deleted_at IS NULL
        WHERE w.daily_on>=($1::timestamptz AT TIME ZONE 'Asia/Bangkok')::date AND w.retired_at IS NOT NULL
          AND NOT EXISTS(SELECT 1 FROM patient_transfer.availability_windows a WHERE a.driver_id=w.driver_id AND a.retired_at IS NULL AND a.starts_at<w.ends_at AND a.ends_at>w.starts_at)
        GROUP BY w.daily_on ORDER BY w.daily_on`,[now])
      result.driverDaysOff=off
      // One entry per trip that still holds a vehicle or driver, with what happened (the last
      // incident, failed pickup, cancellation or stop and the message written then; for a stopped
      // trip, the incident report that led to it), so the
      // dispatcher can release both from one pop-up.
      const {rows:holds}=await client.query(`SELECT h.booking_id AS "bookingId",b.reference,b.status,min(h.starts_at) AS since,
          coalesce(array_agg(DISTINCT h.vehicle_id) FILTER (WHERE h.vehicle_id IS NOT NULL),'{}') AS "vehicleIds",
          coalesce(array_agg(DISTINCT h.driver_id) FILTER (WHERE h.driver_id IS NOT NULL),'{}') AS "driverIds",
          (SELECT json_build_object('command',e.command,'reason',e.command_data->>'reason','role',e.actor_role,'name',u.display_name,'at',e.recorded_at)
            FROM patient_transfer.trip_events e JOIN patient_transfer.users u ON u.id=e.actor_id
            WHERE e.booking_id=h.booking_id AND e.command IN ('REPORT_INCIDENT','FAILED_PICKUP','CANCEL','ABORT','CONFIRM_HANDOVER')
            ORDER BY (b.status='ABORTED' AND e.command='REPORT_INCIDENT') DESC,e.sequence DESC LIMIT 1) AS event
        FROM patient_transfer.resource_holds h LEFT JOIN patient_transfer.bookings b ON b.id=h.booking_id
        WHERE h.ends_at IS NULL GROUP BY h.booking_id,b.reference,b.status ORDER BY min(h.starts_at)`)
      result.holds=holds
    }
    if(user.role==='admin') {
      result.locations=locations.filter(location=>['depot','hospital'].includes(location.kind))
      const {rows:links}=await client.query(`SELECT id,user_id,active,
        EXISTS(SELECT 1 FROM patient_transfer.schedules s WHERE s.driver_id=drivers.id) OR EXISTS(SELECT 1 FROM patient_transfer.resource_holds h WHERE h.driver_id=drivers.id) AS used,
        EXISTS(SELECT 1 FROM patient_transfer.schedules s JOIN patient_transfer.bookings b ON b.id=s.booking_id WHERE s.driver_id=drivers.id AND s.released_at IS NULL AND b.status NOT IN ('COMPLETED','CANCELLED','REJECTED','ABORTED'))
          OR EXISTS(SELECT 1 FROM patient_transfer.resource_holds h WHERE h.driver_id=drivers.id AND h.ends_at IS NULL) AS busy,phone,revision,location_id,available_at,to_char(daily_starts,'HH24:MI') AS daily_start,to_char(daily_ends,'HH24:MI') AS daily_end FROM patient_transfer.drivers`)
      result.drivers=drivers.map(driver=>{
        const row=links.find(link=>link.id===driver.id)
        return {...driver,accountId:row.user_id,rosterActive:row.active,used:row.used,busy:row.busy,phone:row.phone,revision:Number(row.revision),locationId:row.location_id,availableAt:row.available_at,dailyStartTime:row.daily_start,dailyEndTime:row.daily_end}
      })
      const {rows:vehicleRows}=await client.query(`SELECT id,revision,vehicle_type,location_id,available_at,
        EXISTS(SELECT 1 FROM patient_transfer.schedules s WHERE s.vehicle_id=vehicles.id) OR EXISTS(SELECT 1 FROM patient_transfer.resource_holds h WHERE h.vehicle_id=vehicles.id) AS used,
        EXISTS(SELECT 1 FROM patient_transfer.schedules s JOIN patient_transfer.bookings b ON b.id=s.booking_id WHERE s.vehicle_id=vehicles.id AND s.released_at IS NULL AND b.status NOT IN ('COMPLETED','CANCELLED','REJECTED','ABORTED'))
          OR EXISTS(SELECT 1 FROM patient_transfer.resource_holds h WHERE h.vehicle_id=vehicles.id AND h.ends_at IS NULL) AS busy FROM patient_transfer.vehicles`)
      result.vehicles=vehicles.map(vehicle=>{
        const row=vehicleRows.find(row=>row.id===vehicle.id)
        return {...vehicle,revision:Number(row.revision),vehicleType:row.vehicle_type,used:row.used,busy:row.busy,locationId:row.location_id,availableAt:row.available_at}
      })
      const {rows:[configuration]}=await client.query(`SELECT s.depot_name AS center,ST_Y(l.point::geometry) AS latitude,ST_X(l.point::geometry) AS longitude,
        to_char(s.opens_at,'HH24:MI') AS "opensAt",to_char(s.closes_at,'HH24:MI') AS "closesAt"
        FROM patient_transfer.service_settings s JOIN patient_transfer.locations l ON l.id=s.depot_location_id`)
      result.settings=configuration??null
    }
  }
  return result
}
