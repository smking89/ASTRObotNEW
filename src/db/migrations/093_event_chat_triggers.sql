-- Move old event Quick Chat defaults away from Dial-A-Ride and Panic phrases.
-- "Let's go!" opens Dial-A-Ride and "No" picks the Minicopter, so events now
-- use the free wheel phrases "Good Job" and "Nice".

UPDATE custom_event_configs
SET options = json_set(options, '$.quickChatJoin', 'Good Job')
WHERE json_valid(options)
  AND json_extract(options, '$.quickChatJoin') = 'Let''s go!';

UPDATE custom_event_configs
SET options = json_set(options, '$.quickChatLeave', 'Nice')
WHERE json_valid(options)
  AND json_extract(options, '$.quickChatLeave') = 'No';
