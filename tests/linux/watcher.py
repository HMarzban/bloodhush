"""Stands in for the panel of a desktop: owns org.kde.StatusNotifierWatcher and prints who registers an item.
It also takes the notifications, and writes them into the file named on the command line: "+ text", and "-" for one closed."""
import sys

import gi
gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib

XML = """<node><interface name="org.kde.StatusNotifierWatcher">
<method name="RegisterStatusNotifierItem"><arg type="s" direction="in"/></method>
<property name="IsStatusNotifierHostRegistered" type="b" access="read"/></interface></node>"""


def call(bus, sender, path, iface, method, args, invocation):
    print(args.unpack()[0], flush=True)
    invocation.return_value(None)


def acquired(bus, name):
    bus.register_object("/StatusNotifierWatcher", Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0], call,
                        lambda *_: GLib.Variant("b", True), None)


NOTES = """<node><interface name="org.freedesktop.Notifications">
<method name="Notify"><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="s" direction="in"/>
<arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="as" direction="in"/><arg type="a{sv}" direction="in"/>
<arg type="i" direction="in"/><arg type="u" direction="out"/></method>
<method name="CloseNotification"><arg type="u" direction="in"/></method></interface></node>"""


def noted(bus, sender, path, iface, method, args, invocation):
    with open(sys.argv[1], "a") as f:
        f.write(f"+ {args.unpack()[4]}\n" if method == "Notify" else "-\n")
    invocation.return_value(GLib.Variant("(u)", (7,)) if method == "Notify" else None)


def notes(bus, name):
    bus.register_object("/org/freedesktop/Notifications", Gio.DBusNodeInfo.new_for_xml(NOTES).interfaces[0], noted, None, None)


Gio.bus_own_name(Gio.BusType.SESSION, "org.freedesktop.Notifications", Gio.BusNameOwnerFlags.NONE, notes, None, None)
Gio.bus_own_name(Gio.BusType.SESSION, "org.kde.StatusNotifierWatcher", Gio.BusNameOwnerFlags.NONE, acquired, None, None)
GLib.MainLoop().run()
