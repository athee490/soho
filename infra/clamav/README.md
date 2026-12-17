# Local scanner profile

The standard Compose profile uses ClamAV only on the private application network. Port 3310 is never published. New files remain quarantined until the worker records a clean verdict; scanner outage, timeout, stale signatures, or an infected result is fail-closed.

Update the pinned image deliberately, verify its digest, and rehearse both a clean file and the EICAR test string before a release.
