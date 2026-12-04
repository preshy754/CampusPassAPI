using System.Text.Json;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

// Serve index.html, style.css, and app.js from the wwwroot folder
app.UseDefaultFiles();
app.UseStaticFiles();

var dataFilePath = Path.Combine(app.Environment.ContentRootPath, "campus-data.json");
var fileLock = new Lock();

PortalStore LoadStore()
{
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
    lock (fileLock)
    {
        var json = JsonSerializer.Serialize(store, new JsonSerializerOptions { WriteIndented = true });
        File.WriteAllText(dataFilePath, json);
    }
}

app.MapGet("/api/state", () =>
{
    var store = LoadStore();
    return Results.Ok(new { store.Events, store.Passes });
});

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

var port = Environment.GetEnvironmentVariable("PORT") ?? "5055";
app.Urls.Add($"http://0.0.0.0:{port}");

app.Run();

class PortalStore
{
    public List<EventItem> Events { get; set; } = [];
    public List<PassItem> Passes { get; set; } = [];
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