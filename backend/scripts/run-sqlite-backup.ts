import 'dotenv/config'
import { sqliteBackupService } from '../src/services/runtime/sqliteBackupService.js'

sqliteBackupService.runNow('manual_cli')
  .then((result) => console.log(JSON.stringify(result, null, 2)))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
