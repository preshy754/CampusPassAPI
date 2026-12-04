using System.Text.Json;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

app.UseDefaultFiles();
app.UseStaticFiles();

var databaseUrl = Environment.GetEnvironmentVariable("DATABASE_URL");
var dataFilePath = Path.Combine(app.Environment.ContentRootPath, "campus-data.json");
var fileLock = new Lock();

// Convert postgresql://user:pass@host/db?sslmode=require into an Npgsql connection string
string? BuildNpgsqlConnectionString(string? url)
{
    if (string.IsNullOrWhiteSpace(url)) return null;

    var uri = new Uri(url);
    var userInfo = uri.UserInfo.Split(':', 2);
    var username = Uri.UnescapeDataString(userInfo[0]);
    var password = userInfo.Length > 1 ? Uri.UnescapeDataString(userInfo[1]) : "";
    var database = uri.AbsolutePath.TrimStart('/');
    var port = uri.Port > 0 ? uri.Port : 5432;

    return $"Host={uri.Host};Port={port};Database={database};Username={username};Password={password};SSL Mode=Require;Trust Server Certificate=true";
}

var npgsqlConnStr = BuildNpgsqlConnectionString(databaseUrl);

// Create the table automatically on startup if DATABASE_URL is configured
if (npgsqlConnStr is not null)
{
    using var conn = new NpgsqlConnection(npgsqlConnStr);
    conn.Open();
    using var cmd = new NpgsqlCommand("""
        CREATE TABLE IF NOT EXISTS portal_state (
            id INT PRIMARY KEY,
            data JSONB NOT NULL
        );
        """, conn);
    cmd.ExecuteNonQuery();
}

PortalStore LoadStore()
{
    if (npgsqlConnStr is not null)
    {
        using var conn = new NpgsqlConnection(npgsqlConnStr);
        conn.Open();
        using var cmd = new NpgsqlCommand("SELECT data::text FROM portal_state WHERE id = 1;", conn);
        var result = cmd.ExecuteScalar() as string;
        if (string.IsNullOrWhiteSpace(result))
            return new PortalStore();

        return JsonSerializer.Deserialize<PortalStore>(result) ?? new PortalStore();
    }

    lock (fileLock)
    {
        if (!File.Exists(dataFilePath))
            return new PortalStore();

        var json = File.ReadAllText(dataFilePath);
        return JsonSerializer.Deserialize<PortalStore>(json) ?? new PortalStore();
    }
}

void SaveStore(PortalStore store)
{
    var json = JsonSerializer.Serialize(store, new JsonSerializerOptions { WriteIndented = true });

    if (npgsqlConnStr is not null)
    {
        using var conn = new NpgsqlConnection(npgsqlConnStr);
        conn.Open();
        using var cmd = new NpgsqlCommand("""
            INSERT INTO portal_state (id, data)
            VALUES (1, CAST(@data AS jsonb))
            ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data;
            """, conn);
        cmd.Parameters.AddWithValue("data", json);
        cmd.ExecuteNonQuery();
        return;
    }

    lock (fileLock)
    {
        File.WriteAllText(dataFilePath, json);
    }
}

// Get all shared events and passes from the server
app.MapGet("/api/state", () =>
{
    var store = LoadStore();
    return Results.Ok(new { store.Events, store.Passes });
});

// Sign up a new user on the server
app.MapPost("/api/signup", (SignupRequest req) =>
{
    var fullName = (req.FullName ?? "").Trim();
    var matric = (req.Matric ?? "").Trim().ToUpperInvariant();
    var email = (req.Email ?? "").Trim().ToLowerInvariant();
    var password = req.Password ?? "";
    var role = (req.Role ?? "student").Trim().ToLowerInvariant();

    if (string.IsNullOrWhiteSpace(fullName) || string.IsNullOrWhiteSpace(matric) || string.IsNullOrWhiteSpace(email))
        return Results.BadRequest(new { message = "All fields are required." });

    if (password.Length < 6)
        return Results.BadRequest(new { message = "Password must be at least 6 characters." });

    var store = LoadStore();
    if (store.Users.Any(u => u.Email.Equals(email, StringComparison.OrdinalIgnoreCase) ||
                             u.Matric.Equals(matric, StringComparison.OrdinalIgnoreCase)))
    {
        return Results.Conflict(new { message = "An account with this email or matric number already exists." });
    }

    var user = new UserItem
    {
        Id = $"USR-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}",
        FullName = fullName,
        Matric = matric,
        Email = email,
        Password = password,
        Role = role == "organizer" ? "organizer" : "student"
    };

    store.Users.Add(user);
    SaveStore(store);

    return Results.Ok(new { user.Id, user.FullName, user.Matric, user.Email, user.Role });
});

// Log in from any phone using server user records
app.MapPost("/api/login", (LoginRequest req) =>
{
    var identifier = (req.Identifier ?? "").Trim().ToLowerInvariant();
    var password = req.Password ?? "";

    var store = LoadStore();
    var matched = store.Users.FirstOrDefault(u =>
        (u.Email.Equals(identifier, StringComparison.OrdinalIgnoreCase) ||
         u.Matric.Equals(identifier, StringComparison.OrdinalIgnoreCase)) &&
        u.Password == password);

    if (matched is null)
        return Results.Unauthorized();

    return Results.Ok(new { matched.Id, matched.FullName, matched.Matric, matched.Email, matched.Role });
});

// Publish a new event to the server
app.MapPost("/api/events", (EventItem newEvent) =>
{
    if (string.IsNullOrWhiteSpace(newEvent.Title) ||
        string.IsNullOrWhiteSpace(newEvent.Venue) ||
        newEvent.Capacity < 1)
    {
        return Results.BadRequest(new { message = "Please fill out all event fields with a valid capacity." });
    }

    var store = LoadStore();
    newEvent.Id = string.IsNullOrWhiteSpace(newEvent.Id)
        ? $"EVT-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}"
        : newEvent.Id;

    store.Events.Add(newEvent);
    SaveStore(store);
    return Results.Ok(newEvent);
});

// Claim a pass on the server
app.MapPost("/api/passes", (ClaimPassRequest req) =>
{
    var store = LoadStore();
    var targetEvent = store.Events.FirstOrDefault(e => e.Id == req.EventId);
    if (targetEvent is null)
        return Results.NotFound(new { message = "Event not found." });

    if (store.Passes.Any(p => p.EventId == req.EventId && p.StudentId == req.StudentId))
        return Results.Conflict(new { message = "You already have a pass for this event." });

    var claimedCount = store.Passes.Count(p => p.EventId == req.EventId);
    if (claimedCount >= targetEvent.Capacity)
        return Results.BadRequest(new { message = "This event has reached full capacity." });

    var suffix = targetEvent.Id.Length >= 4 ? targetEvent.Id[^4..] : targetEvent.Id;
    var passCode = $"PASS-{suffix}-{req.Matric}";
    var qrPayload = JsonSerializer.Serialize(new
    {
        passCode,
        eventId = targetEvent.Id,
        eventTitle = targetEvent.Title,
        studentId = req.StudentId,
        matric = req.Matric
    });

    var pass = new PassItem
    {
        Id = $"PRS-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}",
        PassCode = passCode,
        QrPayload = qrPayload,
        EventId = targetEvent.Id,
        EventTitle = targetEvent.Title,
        StudentId = req.StudentId,
        StudentName = req.StudentName,
        Matric = req.Matric,
        ClaimedAt = DateTime.UtcNow.ToString("O"),
        CheckedIn = false
    };

    store.Passes.Add(pass);
    SaveStore(store);
    return Results.Ok(pass);
});

// Verify and check in an attendee pass on the server
app.MapPost("/api/passes/verify", (VerifyPassRequest req) =>
{
    var store = LoadStore();
    var rawInput = (req.RawInput ?? "").Trim();
    var parsedCode = rawInput;

    try
    {
        using var doc = JsonDocument.Parse(rawInput);
        if (doc.RootElement.TryGetProperty("passCode", out var codeProp))
            parsedCode = codeProp.GetString() ?? rawInput;

        if (doc.RootElement.TryGetProperty("eventId", out var evProp) &&
            evProp.GetString() != req.EventId)
        {
            return Results.BadRequest(new { message = "Invalid: This QR pass belongs to a different event." });
        }
    }
    catch
    {
        // Plain passCode string entered directly
    }

    var pass = store.Passes.FirstOrDefault(p =>
        p.EventId == req.EventId &&
        (p.PassCode == parsedCode || p.QrPayload == rawInput));

    if (pass is null)
        return Results.NotFound(new { message = "Invalid pass: No matching pass found for this event." });

    if (pass.CheckedIn)
        return Results.Conflict(new { message = $"Already checked in: {pass.StudentName} ({pass.Matric}) — Code: {pass.PassCode}" });

    pass.CheckedIn = true;
    pass.CheckedInAt = DateTime.UtcNow.ToString("O");
    SaveStore(store);

    return Results.Ok(new { message = $"Valid pass — Checked in {pass.StudentName} ({pass.Matric}) for {pass.EventTitle}." });
});

var port = Environment.GetEnvironmentVariable("PORT") ?? "5055";
app.Urls.Add($"http://0.0.0.0:{port}");

app.Run();

record SignupRequest(string FullName, string Matric, string Email, string Password, string Role);
record LoginRequest(string Identifier, string Password);
record ClaimPassRequest(string EventId, string StudentId, string StudentName, string Matric);
record VerifyPassRequest(string EventId, string RawInput);

class PortalStore
{
    public List<UserItem> Users { get; set; } = [];
    public List<EventItem> Events { get; set; } = [];
    public List<PassItem> Passes { get; set; } = [];
}

class UserItem
{
    public string Id { get; set; } = "";
    public string FullName { get; set; } = "";
    public string Matric { get; set; } = "";
    public string Email { get; set; } = "";
    public string Password { get; set; } = "";
    public string Role { get; set; } = "student";
}

class EventItem
{
    public string Id { get; set; } = "";
    public string OrganizerId { get; set; } = "";
    public string OrganizerName { get; set; } = "";
    public string Title { get; set; } = "";
    public string Venue { get; set; } = "";
    public string Date { get; set; } = "";
    public int Capacity { get; set; }
    public string? ImageUrl { get; set; }
}

class PassItem
{
    public string Id { get; set; } = "";
    public string PassCode { get; set; } = "";
    public string QrPayload { get; set; } = "";
    public string EventId { get; set; } = "";
    public string EventTitle { get; set; } = "";
    public string StudentId { get; set; } = "";
    public string StudentName { get; set; } = "";
    public string Matric { get; set; } = "";
    public string ClaimedAt { get; set; } = "";
    public bool CheckedIn { get; set; }
    public string? CheckedInAt { get; set; }
}